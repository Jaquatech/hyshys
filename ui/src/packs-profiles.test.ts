import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from "fastify";
import { buildApp } from "./app.js";

const SCHEMA = readFileSync(new URL("../../db/schema.sql", import.meta.url), "utf8");
const PASSWORD = "correct-horse-1";

function seedPacks(db: DatabaseSync): void {
  const esPack = {
    schema: 1,
    pack: "country-es",
    version: "0.1.0",
    title: { en: "Spain" },
    kind: "country",
    countries: ["ES"],
    languages: ["es", "en"],
    reviewed: false,
    sources: [{ url: "https://example.org/es" }],
    specs: [
      {
        id: "es.dni",
        country: "ES",
        category: "NATIONAL_ID",
        confidence: "high",
        display: "Personal ID (ES, DNI)",
        title: { en: "Spanish DNI" },
        vectors: { text: [{ in: "Mi DNI es 54362315-K", out: "Mi DNI es <NATIONAL_ID_1>" }] },
      },
    ],
  };
  const corePack = {
    schema: 1,
    pack: "eu-core",
    version: "0.1.0",
    title: { en: "EU Core" },
    kind: "core",
    countries: ["EU"],
    languages: ["en"],
    reviewed: true,
    specs: [
      {
        id: "eu.vat.es",
        country: "ES",
        category: "VAT",
        confidence: "high",
        display: "VAT (ES)",
        title: { en: "Spanish VAT" },
        vectors: { text: [{ in: "VAT ESB12345678", out: "VAT <VAT_1>" }] },
      },
      {
        id: "eu.eori",
        country: "EU",
        category: "COMPANY_ID",
        confidence: "medium",
        display: "EORI (EU)",
        title: { en: "EORI" },
      },
    ],
  };

  db.prepare(
    "INSERT INTO rule_packs (id, pack, version, kind, title, reviewed, pack_json) VALUES (1, 'country-es', '0.1.0', 'country', 'Spain', 0, ?)",
  ).run(JSON.stringify(esPack));
  db.prepare(
    "INSERT INTO rule_packs (id, pack, version, kind, title, reviewed, pack_json) VALUES (2, 'eu-core', '0.1.0', 'core', 'EU Core', 1, ?)",
  ).run(JSON.stringify(corePack));
  db.exec(`
    INSERT INTO rule_sets (name, all_rules) VALUES ('default', 1);
    INSERT INTO rules (name, kind, pattern, label, enabled) VALUES
      ('Email', 'builtin', 'email', 'EMAIL', 1),
      ('Person name', 'builtin', 'name', 'NAME', 0);
    INSERT INTO rules (name, kind, pattern, label, enabled, pack_id, spec_id, country, category, confidence, retired, display_name, title) VALUES
      ('es.dni', 'builtin', 'es.dni', 'NATIONAL_ID', 0, 1, 'es.dni', 'ES', 'NATIONAL_ID', 'high', 0, 'Personal ID (ES, DNI)', 'Spanish DNI'),
      ('eu.vat.es', 'builtin', 'eu.vat.es', 'VAT', 0, 2, 'eu.vat.es', 'ES', 'VAT', 'high', 0, 'VAT (ES)', 'Spanish VAT'),
      ('eu.eori', 'builtin', 'eu.eori', 'COMPANY_ID', 0, 2, 'eu.eori', 'EU', 'COMPANY_ID', 'medium', 0, 'EORI (EU)', 'EORI');
  `);
}

async function withEnv(
  fn: (env: { app: FastifyInstance; db: DatabaseSync }) => Promise<void>,
  mockFetch?: typeof fetch,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "hyshys-eu05b-test-"));
  const db = new DatabaseSync(join(dir, "test.db"));
  db.exec(SCHEMA);
  seedPacks(db);
  const app = buildApp({ db, debugUrl: "http://127.0.0.1:9999", fetch: mockFetch });
  try {
    await fn({ app, db });
  } finally {
    await app.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

function call(
  app: FastifyInstance,
  method: InjectOptions["method"],
  url: string,
  payload?: unknown,
  cookie?: string,
): Promise<LightMyRequestResponse> {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  if (method !== "GET") headers["x-requested-with"] = "hyshys";
  return app.inject({ method, url, headers, payload: payload as InjectOptions["payload"] });
}

function cookieOf(res: LightMyRequestResponse): string {
  const line = Array.isArray(res.headers["set-cookie"]) ? res.headers["set-cookie"][0] : res.headers["set-cookie"];
  const match = /hh_session=([^;]*)/.exec(line ?? "");
  assert.ok(match);
  return `hh_session=${match[1]}`;
}

test("GET /api/packs and /api/packs/:pack return counts, review status, and sample texts", () =>
  withEnv(async ({ app }) => {
    const list = await call(app, "GET", "/api/packs");
    assert.equal(list.statusCode, 200);
    const arr = list.json() as Record<string, unknown>[];
    assert.equal(arr.length, 2);
    const es = arr.find((p) => p.pack === "country-es")!;
    assert.equal(es.reviewed, false);
    assert.equal(es.rule_count, 1);
    assert.deepEqual(es.by_category, { NATIONAL_ID: 1 });
    assert.deepEqual(es.by_country, { ES: 1 });

    const detail = await call(app, "GET", "/api/packs/country-es");
    assert.equal(detail.statusCode, 200);
    assert.deepEqual(detail.json().sample_texts, ["Mi DNI es 54362315-K"]);
    assert.equal((detail.json().rules as unknown[]).length, 1);

    assert.equal((await call(app, "GET", "/api/packs/missing")).statusCode, 404);
  }));

test("POST /api/packs/import relays validation failures and audits success", async () => {
  const badFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ error: "pack validation failed (1 problem(s))", failures: ["es.bad: text mismatch"] }), {
      status: 400,
    });
  await withEnv(async ({ app }) => {
    const res = await call(app, "POST", "/api/packs/import", { pack: "bad-pack" });
    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.json().failures, ["es.bad: text mismatch"]);
  }, badFetch);

  const okFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ pack: "country-es", version: "0.2.0", specs: 1, added: 0 }), { status: 200 });
  await withEnv(async ({ app }) => {
    const res = await call(app, "POST", "/api/packs/import", { pack: "country-es", version: "0.2.0" });
    assert.equal(res.statusCode, 201, res.body);
    const audit = (await call(app, "GET", "/api/audit")).json() as { items: { action: string; object: string }[] };
    assert.equal(audit.items[0].action, "pack.import");
    assert.equal(audit.items[0].object, "country-es");
  }, okFetch);
});

test("profiles lifecycle: templates, resolve dry-run, create, modified guard, force apply, coverage, delete, audit", () =>
  withEnv(async ({ app, db }) => {
    const tpls = (await call(app, "GET", "/api/profiles/templates")).json() as { name: string }[];
    assert.deepEqual(tpls.map((t) => t.name), ["company-base", "office-es"]);

    // Dry run resolve writes nothing.
    const resolved = await call(app, "POST", "/api/profiles/resolve", {
      name: "es-hr",
      extends: "company-base",
      countries: ["ES"],
      domains: ["health"],
      overrides: { name: { enabled: true } },
    });
    assert.equal(resolved.statusCode, 200, resolved.body);
    const codes = (resolved.json().notices as { code: string }[]).map((n) => n.code);
    assert.ok(codes.includes("unreviewed_pack"));
    assert.ok(codes.includes("health_strict_recommended"));
    assert.ok(codes.includes("disabled_builtin"));
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM profiles").get() as { n: number }).n, 0);

    // Create + apply profile (leaves 'Person name' globally off).
    const created = await call(app, "POST", "/api/profiles", {
      name: "es-hr",
      extends: "company-base",
      countries: ["ES"],
      sensitivity: "strict",
      label_mode: "category",
      allowlist: ["ESB12345678"],
    });
    assert.equal(created.statusCode, 201, created.body);
    const profileId = created.json().id as number;
    const setId = created.json().applied_rule_set_id as number;
    assert.equal((db.prepare("SELECT enabled FROM rules WHERE pattern = 'name'").get() as { enabled: number }).enabled, 0);

    // Coverage matrix by profile.
    const cov = await call(app, "GET", "/api/coverage?profile=es-hr");
    assert.equal(cov.statusCode, 200, cov.body);
    const cells = cov.json().cells as { country: string; category: string; status: string }[];
    assert.equal(cells.find((c) => c.country === "ES" && c.category === "NATIONAL_ID")!.status, "experimental");
    assert.equal(cells.find((c) => c.country === "ES" && c.category === "VAT")!.status, "covered");

    // Hand edit rule set -> profile becomes modified -> apply requires force: true.
    assert.equal((await call(app, "PUT", `/api/rule-sets/${setId}`, { name: "es-hr", rule_ids: [] })).statusCode, 200);
    const blocked = await call(app, "POST", `/api/profiles/${profileId}/apply`, {});
    assert.equal(blocked.statusCode, 409);
    const forced = await call(app, "POST", `/api/profiles/${profileId}/apply`, { force: true });
    assert.equal(forced.statusCode, 200, forced.body);
    assert.equal(forced.json().modified, false);

    // Delete profile keeps the applied rule set intact.
    assert.equal((await call(app, "DELETE", `/api/profiles/${profileId}`)).statusCode, 204);
    assert.ok(db.prepare("SELECT 1 FROM rule_sets WHERE id = ?").get(setId));

    // Audit paging.
    const page1 = (await call(app, "GET", "/api/audit?limit=2")).json() as { items: { id: number; action: string }[]; next_before: number | null };
    assert.equal(page1.items.length, 2);
    assert.ok(page1.next_before !== null);
    const page2 = (await call(app, "GET", `/api/audit?limit=2&before=${page1.next_before}`)).json() as { items: { id: number }[] };
    assert.ok(page2.items.length >= 1);
  }));

test("viewer can read packs/profiles/coverage/audit and gets 403 on all writes", () =>
  withEnv(async ({ app }) => {
    const admin = cookieOf(await call(app, "POST", "/api/auth/setup", { username: "admin", password: PASSWORD }));
    assert.equal(
      (await call(app, "POST", "/api/users", { username: "bob", password: PASSWORD, role: "viewer" }, admin)).statusCode,
      201,
    );
    const viewer = cookieOf(await call(app, "POST", "/api/auth/login", { username: "bob", password: PASSWORD }));

    for (const url of ["/api/packs", "/api/packs/country-es", "/api/profiles", "/api/profiles/templates", "/api/coverage", "/api/audit"]) {
      assert.equal((await call(app, "GET", url, undefined, viewer)).statusCode, 200, `viewer GET ${url}`);
    }
    for (const [method, url, body] of [
      ["POST", "/api/packs/import", { pack: "x" }],
      ["POST", "/api/profiles/resolve", { name: "x" }],
      ["POST", "/api/profiles", { name: "x" }],
      ["PUT", "/api/profiles/1", { name: "x" }],
      ["POST", "/api/profiles/1/apply", {}],
      ["DELETE", "/api/profiles/1", undefined],
    ] as const) {
      assert.equal((await call(app, method, url, body, viewer)).statusCode, 403, `viewer ${method} ${url}`);
    }
  }));
