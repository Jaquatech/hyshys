import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from "fastify";
import { buildApp } from "./app.js";
import { decryptUpstreamKey, parseMasterKey } from "./crypto-key.js";
import { exportConfig } from "./routes/config-transfer.js";

const SCHEMA = readFileSync(new URL("../../db/schema.sql", import.meta.url), "utf8");
const TEST_MASTER_KEY = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";

async function withEnv(masterKey: string | undefined, fn: (app: FastifyInstance, db: DatabaseSync) => Promise<void>) {
  const prev = process.env.HYSHYS_MASTER_KEY;
  if (masterKey === undefined) delete process.env.HYSHYS_MASTER_KEY;
  else process.env.HYSHYS_MASTER_KEY = masterKey;
  const dir = mkdtempSync(join(tmpdir(), "hyshys-model-routing-test-"));
  const db = new DatabaseSync(join(dir, "test.db"));
  db.exec(SCHEMA);
  db.exec("INSERT INTO rule_sets (name, all_rules) VALUES ('default', 1)");
  const app = buildApp({ db, debugUrl: "http://127.0.0.1:1" });
  try {
    await fn(app, db);
  } finally {
    await app.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
    if (prev === undefined) delete process.env.HYSHYS_MASTER_KEY;
    else process.env.HYSHYS_MASTER_KEY = prev;
  }
}

function call(app: FastifyInstance, method: InjectOptions["method"], url: string, payload?: unknown): Promise<LightMyRequestResponse> {
  const headers: Record<string, string> = {};
  if (method !== "GET") headers["x-requested-with"] = "hyshys";
  return app.inject({ method, url, headers, payload: payload as InjectOptions["payload"] });
}

test("upstreams and model routes CRUD with encrypted API key and no leakage", () =>
  withEnv(TEST_MASTER_KEY, async (app, db) => {
    const local = await call(app, "POST", "/api/upstreams", {
      id: "ollama-local",
      name: "Ollama Local",
      base_url: "http://127.0.0.1:11434/",
      max_concurrent: 1,
      max_queue: 8,
      queue_timeout_s: 30,
    });
    assert.equal(local.statusCode, 201, local.body);
    assert.equal(local.json().base_url, "http://127.0.0.1:11434");
    assert.equal(local.json().has_key, false);
    assert.equal("api_key_enc" in local.json(), false);

    const cloud = await call(app, "POST", "/api/upstreams", {
      id: "openai-cloud",
      name: "OpenAI",
      base_url: "https://api.openai.com",
      api_key: "fictional-cloud-secret-01",
    });
    assert.equal(cloud.statusCode, 201, cloud.body);
    assert.equal(cloud.json().has_key, true);
    assert.ok(!cloud.body.includes("fictional-cloud-secret-01"));
    assert.ok(!cloud.body.includes("api_key_enc"));

    // Stored encrypted and decryptable with Go-compatible format.
    const row = db.prepare("SELECT api_key_enc FROM upstreams WHERE id = 'openai-cloud'").get() as { api_key_enc: string };
    assert.ok(row.api_key_enc.startsWith("v1:"));
    assert.ok(!row.api_key_enc.includes("fictional-cloud-secret-01"));
    const { key } = parseMasterKey(TEST_MASTER_KEY);
    assert.equal(decryptUpstreamKey(key!, "openai-cloud", row.api_key_enc), "fictional-cloud-secret-01");

    // Precedence order on GET /api/model-routes: exact -> longest prefix -> *.
    const rWild = await call(app, "POST", "/api/model-routes", { pattern: "*", upstream_id: "openai-cloud" });
    const rShort = await call(app, "POST", "/api/model-routes", { pattern: "llama*", upstream_id: "ollama-local" });
    const rLong = await call(app, "POST", "/api/model-routes", { pattern: "llama3*", upstream_id: "ollama-local" });
    const rExact = await call(app, "POST", "/api/model-routes", { pattern: "llama3.2", upstream_id: "ollama-local" });
    assert.equal(rWild.statusCode, 201);
    assert.equal(rShort.statusCode, 201);
    assert.equal(rLong.statusCode, 201);
    assert.equal(rExact.statusCode, 201);

    const listed = (await call(app, "GET", "/api/model-routes")).json() as { pattern: string }[];
    assert.deepEqual(
      listed.map((r) => r.pattern),
      ["llama3.2", "llama3*", "llama*", "*"],
    );

    // Deleting an upstream still referenced by a model route fails with 409.
    const delBusy = await call(app, "DELETE", "/api/upstreams/openai-cloud");
    assert.equal(delBusy.statusCode, 409);

    // Updating non-key field preserves api_key_enc.
    const upd = await call(app, "PUT", "/api/upstreams/openai-cloud", { name: "OpenAI EU" });
    assert.equal(upd.statusCode, 200);
    assert.equal(upd.json().has_key, true);

    // Config export never contains api_key_enc or plaintext key, and re-import preserves existing key.
    const exported = exportConfig(db, new Date());
    const exportedJson = JSON.stringify(exported);
    assert.ok(!exportedJson.includes(row.api_key_enc));
    assert.ok(!exportedJson.includes("fictional-cloud-secret-01"));
    assert.ok(!/api_key_enc|has_key/.test(exportedJson));

    // Import with an injected api_key warns and ignores it, preserving stored api_key_enc.
    const withSecret = {
      ...exported,
      upstreams: [
        ...(exported.upstreams as Record<string, unknown>[]).map((u) =>
          u.id === "openai-cloud" ? { ...u, name: "OpenAI Updated", api_key: "ignored-secret" } : u,
        ),
      ],
    };
    const applied = await call(app, "POST", "/api/config/import/apply", withSecret);
    assert.equal(applied.statusCode, 200, applied.body);
    assert.ok((applied.json().warnings as string[]).some((w) => w.includes("api_key")));
    const afterRow = db.prepare("SELECT api_key_enc FROM upstreams WHERE id = 'openai-cloud'").get() as { api_key_enc: string };
    assert.equal(afterRow.api_key_enc, row.api_key_enc);

    // clear_api_key wipes the stored key.
    const cleared = await call(app, "PUT", "/api/upstreams/openai-cloud", { clear_api_key: true });
    assert.equal(cleared.statusCode, 200);
    assert.equal(cleared.json().has_key, false);
  }));

test("saving an API key requires HYSHYS_MASTER_KEY; keyless local upstream still works", () =>
  withEnv(undefined, async (app) => {
    const get = await call(app, "GET", "/api/upstreams");
    assert.equal(get.statusCode, 200);
    assert.equal(get.json().master_key_configured, false);

    const local = await call(app, "POST", "/api/upstreams", {
      id: "ollama",
      name: "Ollama",
      base_url: "http://127.0.0.1:11434",
    });
    assert.equal(local.statusCode, 201, local.body);

    const cloud = await call(app, "POST", "/api/upstreams", {
      id: "cloud",
      name: "Cloud",
      base_url: "https://api.example.com",
      api_key: "fictional-key",
    });
    assert.equal(cloud.statusCode, 400);
    assert.match(cloud.json().error, /HYSHYS_MASTER_KEY/);
  }));

test("invalid model patterns rejected", () =>
  withEnv(undefined, async (app) => {
    await call(app, "POST", "/api/upstreams", { id: "ollama", name: "Ollama", base_url: "http://127.0.0.1:11434/v1/" });
    const list = (await call(app, "GET", "/api/upstreams")).json() as { upstreams: { base_url: string }[] };
    assert.equal(list.upstreams[0].base_url, "http://127.0.0.1:11434");
    for (const bad of ["", "llama 3", "*llama", "a*b*"]) {
      const res = await call(app, "POST", "/api/model-routes", { pattern: bad, upstream_id: "ollama" });
      assert.equal(res.statusCode, 400, `expected 400 for pattern ${JSON.stringify(bad)}`);
    }
  }));

test("POST /api/upstreams/test probes ollama and openai endpoints and normalizes /v1", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hyshys-model-routing-probe-"));
  const db = new DatabaseSync(join(dir, "test.db"));
  db.exec(SCHEMA);
  db.exec("INSERT INTO rule_sets (name, all_rules) VALUES ('default', 1)");
  const seen: { url: string; headers: Record<string, string>; redirect?: string }[] = [];
  const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    seen.push({ url: u, headers: (init?.headers as Record<string, string>) ?? {}, redirect: init?.redirect });
    if (u.endsWith("/api/tags")) {
      return new Response(JSON.stringify({ models: [{ name: "qwen2.5:7b" }, { name: "llama3.2" }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ data: [{ id: "gpt-4o-mini" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof globalThis.fetch;

  const Fastify = (await import("fastify")).default;
  const { registerModelRouting } = await import("./routes/model-routing.js");
  const app = Fastify();
  registerModelRouting(app, db, { masterKeyRaw: TEST_MASTER_KEY, fetch: fakeFetch });
  try {
    const ollamaRes = await app.inject({
      method: "POST",
      url: "/api/upstreams/test",
      payload: { base_url: "http://127.0.0.1:11434/v1/", type: "ollama" },
    });
    assert.equal(ollamaRes.statusCode, 200);
    assert.equal(ollamaRes.json().ok, true);
    assert.deepEqual(ollamaRes.json().models, ["llama3.2", "qwen2.5:7b"]);
    assert.equal(seen[0].url, "http://127.0.0.1:11434/api/tags");

    const openaiRes = await app.inject({
      method: "POST",
      url: "/api/upstreams/test",
      payload: { base_url: "https://api.openai.com/v1", type: "openai", api_key: "fictional-key-01" },
    });
    assert.equal(openaiRes.statusCode, 200);
    assert.equal(openaiRes.json().ok, true);
    assert.deepEqual(openaiRes.json().models, ["gpt-4o-mini"]);
    assert.equal(seen[1].url, "https://api.openai.com/v1/models");
    assert.equal(seen[1].headers.authorization, "Bearer fictional-key-01");

    // A saved key is never sent to a different Base URL than the one it was saved for.
    const created = await app.inject({
      method: "POST",
      url: "/api/upstreams",
      payload: { id: "cloud-saved", name: "Cloud", base_url: "https://api.example.com", api_key: "fictional-saved-key" },
    });
    assert.equal(created.statusCode, 201, created.body);
    const before = seen.length;
    const exfil = await app.inject({
      method: "POST",
      url: "/api/upstreams/test",
      payload: { base_url: "https://attacker.example.net", type: "openai", upstream_id: "cloud-saved" },
    });
    assert.equal(exfil.statusCode, 200);
    assert.equal(exfil.json().ok, false);
    assert.match(exfil.json().message, /saved Base URL/);
    assert.equal(seen.length, before, "no request may be sent with the saved key to another host");

    // Same URL (with a trailing /v1) does use the saved key.
    const same = await app.inject({
      method: "POST",
      url: "/api/upstreams/test",
      payload: { base_url: "https://api.example.com/v1/", type: "openai", upstream_id: "cloud-saved" },
    });
    assert.equal(same.json().ok, true);
    assert.equal(seen.at(-1)?.headers.authorization, "Bearer fictional-saved-key");
    assert.equal(seen.at(-1)?.redirect, "manual");
  } finally {
    await app.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
