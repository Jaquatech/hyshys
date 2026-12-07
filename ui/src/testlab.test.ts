import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { Writable } from "node:stream";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from "fastify";
import { buildApp } from "./app.js";

const SCHEMA = readFileSync(new URL("../../db/schema.sql", import.meta.url), "utf8");
const PASSWORD = "correct-horse-1";
const TOKEN = "Bearer sekret-token-value";
const KEY = "hh_sekretkey123456";

interface Seen {
  method: string;
  path: string;
  body: Record<string, unknown> | undefined;
}

interface Env {
  app: FastifyInstance;
  db: DatabaseSync;
  seen: Seen[];
  log: string[];
}

async function withEnv(fn: (env: Env) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "hyshys-testlab-test-"));
  const db = new DatabaseSync(join(dir, "test.db"));
  db.exec(SCHEMA);
  const seen: Seen[] = [];
  const log: string[] = [];
  const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    seen.push({ method: init?.method ?? "GET", path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (path === "/testlab/truth") return new Response("msg_id,field\n", { status: 200, headers: { "content-type": "text/csv" } });
    if (path === "/testlab/start") return new Response(JSON.stringify({ state: "running" }), { status: 202 });
    return new Response(JSON.stringify({ state: "idle", path }), { status: 200 });
  }) as typeof fetch;
  const stream = new Writable({
    write(chunk, _enc, cb) {
      log.push(String(chunk));
      cb();
    },
  });
  const app = buildApp({ db, debugUrl: "http://127.0.0.1:1", fetch: fakeFetch }, { logger: { level: "trace", stream } });
  try {
    await fn({ app, db, seen, log });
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

const valid = {
  name: "Orders",
  route_id: "crm",
  message: { customer: { email: "a@example.com" }, n: 1 },
  fields: [
    { path: "customer.email", type: "email" },
    { path: "n", type: "sequence", prefix: "x", start: 5 },
  ],
  id_field: "ref",
  per_minute: 120,
  total: 50,
  seed: 7,
};

test("create, list, update, delete keeps generator parameters", () =>
  withEnv(async ({ app }) => {
    const made = await call(app, "POST", "/api/testlab/cases", valid);
    assert.equal(made.statusCode, 201, made.body);
    const c = made.json();
    assert.deepEqual(c.fields, valid.fields);
    assert.deepEqual(c.message, valid.message);
    assert.equal(c.seed, 7);

    const defaults = await call(app, "POST", "/api/testlab/cases", { name: "a", route_id: "r", message: {} });
    assert.equal(defaults.json().per_minute, 60);
    assert.equal(defaults.json().total, 100);
    assert.deepEqual((await call(app, "GET", "/api/testlab/cases")).json().map((x: { name: string }) => x.name), ["a", "Orders"]);

    const put = await call(app, "PUT", `/api/testlab/cases/${c.id}`, { name: "Orders 2", total: 10 });
    assert.equal(put.statusCode, 200, put.body);
    assert.equal(put.json().name, "Orders 2");
    assert.equal(put.json().total, 10);
    assert.deepEqual(put.json().fields, valid.fields);

    assert.equal((await call(app, "DELETE", `/api/testlab/cases/${c.id}`)).statusCode, 204);
    assert.equal((await call(app, "DELETE", `/api/testlab/cases/${c.id}`)).statusCode, 404);
    assert.equal((await call(app, "PUT", `/api/testlab/cases/${c.id}`, { name: "x" })).statusCode, 404);
  }));

test("validation and unique names", () =>
  withEnv(async ({ app }) => {
    const bad: unknown[] = [
      { ...valid, name: "" },
      { ...valid, name: "x".repeat(81) },
      { ...valid, route_id: "Bad Route" },
      { ...valid, message: "text" },
      { ...valid, fields: [{ path: "a" }] },
      { ...valid, fields: "no" },
      { ...valid, per_minute: 0 },
      { ...valid, per_minute: 601 },
      { ...valid, total: 10001 },
      { ...valid, seed: 1.5 },
      [],
    ];
    for (const payload of bad) {
      assert.equal((await call(app, "POST", "/api/testlab/cases", payload)).statusCode, 400, JSON.stringify(payload));
    }
    assert.equal((await call(app, "POST", "/api/testlab/cases", valid)).statusCode, 201);
    assert.equal((await call(app, "POST", "/api/testlab/cases", valid)).statusCode, 409);
    const other = await call(app, "POST", "/api/testlab/cases", { ...valid, name: "Other" });
    assert.equal((await call(app, "PUT", `/api/testlab/cases/${other.json().id}`, { name: "Orders" })).statusCode, 409);
    assert.equal((await call(app, "PUT", `/api/testlab/cases/${other.json().id}`, { name: "Other" })).statusCode, 200);
  }));

test("start sends the saved case and passes the secrets through without storing or logging them", () =>
  withEnv(async ({ app, db, seen, log }) => {
    const id = (await call(app, "POST", "/api/testlab/cases", valid)).json().id;
    const res = await call(app, "POST", `/api/testlab/cases/${id}/start`, { authorization: TOKEN, hyshys_key: KEY });
    assert.equal(res.statusCode, 202, res.body);
    const sent = seen.find((s) => s.path === "/testlab/start");
    assert.ok(sent?.body);
    assert.equal(sent.body.route, "crm");
    assert.equal(sent.body.authorization, TOKEN);
    assert.equal(sent.body.key, KEY);
    assert.equal(sent.body.id_field, "ref");
    assert.equal(sent.body.per_minute, 120);
    assert.deepEqual(sent.body.fields, valid.fields);

    const noSecrets = await call(app, "POST", `/api/testlab/cases/${id}/start`);
    assert.equal(noSecrets.statusCode, 202);
    const last = seen.filter((s) => s.path === "/testlab/start").at(-1);
    assert.equal(last?.body?.authorization, undefined);
    assert.equal(last?.body?.key, undefined);

    assert.equal((await call(app, "POST", `/api/testlab/cases/${id}/start`, { authorization: 5 })).statusCode, 400);
    assert.equal((await call(app, "POST", "/api/testlab/cases/999/start")).statusCode, 404);

    const dump = JSON.stringify(db.prepare("SELECT * FROM testlab_cases").all()) + log.join("") + res.body;
    assert.ok(!dump.includes("sekret"), "secret found in the database, the log or the answer");
  }));

test("stop, status, generators, preview and truth relay to the proxy", () =>
  withEnv(async ({ app, seen }) => {
    assert.equal((await call(app, "POST", "/api/testlab/stop")).statusCode, 200);
    assert.equal((await call(app, "GET", "/api/testlab/status")).json().path, "/testlab/status");
    assert.equal((await call(app, "GET", "/api/testlab/generators")).statusCode, 200);
    assert.equal((await call(app, "POST", "/api/testlab/preview", valid)).statusCode, 200);
    assert.equal(seen.find((s) => s.path === "/testlab/preview")?.body?.route, "crm");
    const truth = await call(app, "GET", "/api/testlab/truth");
    assert.equal(truth.statusCode, 200);
    assert.match(String(truth.headers["content-type"]), /text\/csv/);
    assert.equal(truth.body, "msg_id,field\n");
  }));

test("an unreachable proxy answers 502", () =>
  withEnv(async () => {
    const dir = mkdtempSync(join(tmpdir(), "hyshys-testlab-down-"));
    const db = new DatabaseSync(join(dir, "t.db"));
    db.exec(SCHEMA);
    const app = buildApp({
      db,
      debugUrl: "http://127.0.0.1:1",
      fetch: (async () => {
        throw new Error("down");
      }) as typeof fetch,
    });
    try {
      assert.equal((await call(app, "GET", "/api/testlab/status")).statusCode, 502);
      assert.equal((await call(app, "GET", "/api/testlab/truth")).statusCode, 502);
    } finally {
      await app.close();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }));

test("viewers read; start, stop and truth are admin only", () =>
  withEnv(async ({ app }) => {
    const admin = cookieOf(await call(app, "POST", "/api/auth/setup", { username: "admin", password: PASSWORD }));
    await call(app, "POST", "/api/users", { username: "watcher", password: PASSWORD, role: "viewer" }, admin);
    const viewer = cookieOf(await call(app, "POST", "/api/auth/login", { username: "watcher", password: PASSWORD }));

    const made = await call(app, "POST", "/api/testlab/cases", valid, admin);
    assert.equal(made.statusCode, 201, made.body);
    const id = made.json().id;

    assert.equal((await call(app, "GET", "/api/testlab/cases", undefined, viewer)).statusCode, 200);
    assert.equal((await call(app, "GET", "/api/testlab/status", undefined, viewer)).statusCode, 200);
    assert.equal((await call(app, "GET", "/api/testlab/generators", undefined, viewer)).statusCode, 200);
    assert.equal((await call(app, "POST", "/api/testlab/preview", valid, viewer)).statusCode, 200);

    assert.equal((await call(app, "POST", "/api/testlab/cases", { ...valid, name: "v" }, viewer)).statusCode, 403);
    assert.equal((await call(app, "PUT", `/api/testlab/cases/${id}`, { total: 5 }, viewer)).statusCode, 403);
    assert.equal((await call(app, "DELETE", `/api/testlab/cases/${id}`, undefined, viewer)).statusCode, 403);
    assert.equal((await call(app, "POST", `/api/testlab/cases/${id}/start`, {}, viewer)).statusCode, 403);
    assert.equal((await call(app, "POST", "/api/testlab/stop", {}, viewer)).statusCode, 403);
    assert.equal((await call(app, "GET", "/api/testlab/truth", undefined, viewer)).statusCode, 403);

    assert.equal((await call(app, "POST", `/api/testlab/cases/${id}/start`, {}, admin)).statusCode, 202);
    assert.equal((await call(app, "POST", "/api/testlab/stop", {}, admin)).statusCode, 200);
    assert.equal((await call(app, "GET", "/api/testlab/truth", undefined, admin)).statusCode, 200);
  }));
