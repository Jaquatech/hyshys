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

interface Env {
  app: FastifyInstance;
  db: DatabaseSync;
}

async function withEnv(fn: (env: Env) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "hyshys-relay-routes-test-"));
  const db = new DatabaseSync(join(dir, "test.db"));
  db.exec(SCHEMA);
  const app = buildApp({ db, debugUrl: "http://127.0.0.1:1" });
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
  const header = res.headers["set-cookie"];
  const line = Array.isArray(header) ? header[0] : header;
  const match = /hh_session=([^;]*)/.exec(line ?? "");
  assert.ok(match, "expected a session cookie");
  return `hh_session=${match[1]}`;
}

const valid = { id: "crm", name: "CRM", target_url: "http://h:9/api/" };

test("create, list, update, delete", () =>
  withEnv(async ({ app }) => {
    const created = await call(app, "POST", "/api/relay-routes", { ...valid, methods: ["post", "GET", "get"] });
    assert.equal(created.statusCode, 201, created.body);
    const route = created.json();
    assert.equal(route.target_url, "http://h:9/api"); // trailing slash removed
    assert.deepEqual(route.methods, ["GET", "POST"]);
    assert.equal(route.enabled, true);
    assert.equal(route.require_key, false);
    assert.equal(route.dry_run, false);
    assert.equal(route.max_body_kb, 1024);
    assert.equal(route.timeout_s, 30);
    assert.equal(route.rule_set_id, null);
    assert.equal(route.rule_set_name, null);
    assert.equal(route.requests_24h, 0);

    const defaults = await call(app, "POST", "/api/relay-routes", { id: "b", name: "A first", target_url: "https://x.example" });
    assert.deepEqual(defaults.json().methods, ["POST", "PUT", "PATCH"]);

    const listed = (await call(app, "GET", "/api/relay-routes")).json();
    assert.deepEqual(listed.map((r: { id: string }) => r.id), ["b", "crm"]); // by name

    const put = await call(app, "PUT", "/api/relay-routes/crm", { name: "CRM 2", enabled: false, timeout_s: 60 });
    assert.equal(put.statusCode, 200, put.body);
    assert.equal(put.json().name, "CRM 2");
    assert.equal(put.json().enabled, false);
    assert.equal(put.json().timeout_s, 60);
    assert.equal(put.json().target_url, "http://h:9/api");

    assert.equal((await call(app, "DELETE", "/api/relay-routes/crm")).statusCode, 204);
    assert.equal((await call(app, "GET", "/api/relay-routes")).json().length, 1);
  }));

test("use_client_set round trips and must be a boolean", () =>
  withEnv(async ({ app }) => {
    const off = await call(app, "POST", "/api/relay-routes", valid);
    assert.equal(off.json().use_client_set, false);
    const on = await call(app, "POST", "/api/relay-routes", { ...valid, id: "on", use_client_set: true });
    assert.equal(on.statusCode, 201, on.body);
    assert.equal(on.json().use_client_set, true);

    const put = await call(app, "PUT", "/api/relay-routes/crm", { use_client_set: true });
    assert.equal(put.json().use_client_set, true);
    assert.equal((await call(app, "PUT", "/api/relay-routes/crm", { name: "x" })).json().use_client_set, true); // kept
    assert.equal((await call(app, "PUT", "/api/relay-routes/crm", { use_client_set: false })).json().use_client_set, false);
    const listed = (await call(app, "GET", "/api/relay-routes")).json();
    const byId = Object.fromEntries(listed.map((r: { id: string; use_client_set: boolean }) => [r.id, r.use_client_set]));
    assert.deepEqual(byId, { crm: false, on: true });

    for (const bad of [1, "true", null]) {
      assert.equal((await call(app, "POST", "/api/relay-routes", { ...valid, id: "bad", use_client_set: bad })).statusCode, 400);
      assert.equal((await call(app, "PUT", "/api/relay-routes/crm", { use_client_set: bad })).statusCode, 400);
    }
  }));

test("requests_24h counts relay events of the route in the last day", () =>
  withEnv(async ({ app, db }) => {
    await call(app, "POST", "/api/relay-routes", valid);
    const ins = db.prepare("INSERT INTO events (ts, mode, route_id) VALUES (datetime('now', ?), ?, ?)");
    ins.run("-1 hours", "relay", "crm");
    ins.run("-2 hours", "relay", "crm");
    ins.run("-30 hours", "relay", "crm");
    ins.run("-1 hours", "relay", "other");
    ins.run("-1 hours", "llm", null);
    assert.equal((await call(app, "GET", "/api/relay-routes")).json()[0].requests_24h, 2);
  }));

test("invalid input is 400", () =>
  withEnv(async ({ app }) => {
    const bad: Record<string, unknown>[] = [
      { ...valid, id: "Bad_ID" },
      { ...valid, id: "" },
      { ...valid, id: "a".repeat(41) },
      { ...valid, id: "-a" },
      { ...valid, target_url: "ftp://x" },
      { ...valid, target_url: "http://u:p@h" },
      { ...valid, target_url: "http://h/?q=1" },
      { ...valid, target_url: "http://h/#f" },
      { ...valid, target_url: "not a url" },
      { ...valid, methods: [] },
      { ...valid, methods: ["TRACE"] },
      { ...valid, rule_set_id: 999 },
      { ...valid, max_body_kb: 0 },
      { ...valid, max_body_kb: 10241 },
      { ...valid, timeout_s: 0 },
      { ...valid, timeout_s: 301 },
      { ...valid, enabled: "yes" },
      { ...valid, name: "" },
    ];
    for (const payload of bad) {
      const res = await call(app, "POST", "/api/relay-routes", payload);
      assert.equal(res.statusCode, 400, JSON.stringify(payload));
    }
    assert.equal((await call(app, "GET", "/api/relay-routes")).json().length, 0);

    await call(app, "POST", "/api/relay-routes", valid);
    assert.equal((await call(app, "PUT", "/api/relay-routes/crm", { timeout_s: 301 })).statusCode, 400);
    assert.equal((await call(app, "PUT", "/api/relay-routes/crm", { rule_set_id: 999 })).statusCode, 400);
  }));

test("duplicate id is 409, unknown id is 404", () =>
  withEnv(async ({ app }) => {
    await call(app, "POST", "/api/relay-routes", valid);
    const dup = await call(app, "POST", "/api/relay-routes", valid);
    assert.equal(dup.statusCode, 409);
    assert.match(dup.json().error ?? dup.body, /route id already exists/);
    assert.equal((await call(app, "PUT", "/api/relay-routes/nope", { name: "x" })).statusCode, 404);
    assert.equal((await call(app, "DELETE", "/api/relay-routes/nope")).statusCode, 404);
  }));

test("deleting a rule set clears rule_set_id of its routes", () =>
  withEnv(async ({ app }) => {
    const set = await call(app, "POST", "/api/rule-sets", { name: "Strict" });
    assert.equal(set.statusCode, 201, set.body);
    const setId = set.json().id;
    const made = await call(app, "POST", "/api/relay-routes", { ...valid, rule_set_id: setId });
    assert.equal(made.json().rule_set_name, "Strict");
    assert.equal((await call(app, "DELETE", `/api/rule-sets/${setId}`)).statusCode, 204);
    const after = (await call(app, "GET", "/api/relay-routes")).json();
    assert.equal(after[0].rule_set_id, null);
    assert.equal(after[0].rule_set_name, null);
  }));

test("a viewer can read but not write", () =>
  withEnv(async ({ app }) => {
    const setup = await call(app, "POST", "/api/auth/setup", { username: "admin", password: PASSWORD });
    const admin = cookieOf(setup);
    const user = await call(app, "POST", "/api/users", { username: "watcher", password: PASSWORD, role: "viewer" }, admin);
    assert.equal(user.statusCode, 201, user.body);
    const viewer = cookieOf(await call(app, "POST", "/api/auth/login", { username: "watcher", password: PASSWORD }));

    assert.equal((await call(app, "POST", "/api/relay-routes", valid, admin)).statusCode, 201);
    assert.equal((await call(app, "GET", "/api/relay-routes", undefined, viewer)).statusCode, 200);
    assert.equal((await call(app, "POST", "/api/relay-routes", { ...valid, id: "two" }, viewer)).statusCode, 403);
    assert.equal((await call(app, "PUT", "/api/relay-routes/crm", { name: "x" }, viewer)).statusCode, 403);
    assert.equal((await call(app, "DELETE", "/api/relay-routes/crm", undefined, viewer)).statusCode, 403);
  }));
