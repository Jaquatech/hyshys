import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import type { FastifyInstance } from "fastify";
import { buildApp } from "./app.js";
import { usesUnsupportedSyntax } from "./routes/rules.js";

const SCHEMA = readFileSync(new URL("../../db/schema.sql", import.meta.url), "utf8");
const RE2_MSG = "pattern uses syntax the proxy engine does not support";

interface Env {
  app: FastifyInstance;
  db: DatabaseSync;
}

// Fresh temp database per test, schema applied, built-in rules inserted.
async function withEnv(
  fn: (env: Env) => Promise<void>,
  opts: { debugUrl?: string; fetch?: typeof fetch; webDir?: string } = {},
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "hyshys-ui-test-"));
  const db = new DatabaseSync(join(dir, "test.db"));
  db.exec(SCHEMA);
  db.exec(`INSERT INTO rules (name, kind, pattern, label) VALUES
    ('Email address', 'builtin', 'email', 'EMAIL'),
    ('IPv4 address', 'builtin', 'ipv4', 'IPV4'),
    ('Phone number', 'builtin', 'phone', 'PHONE')`);
  const app = buildApp(
    { db, debugUrl: opts.debugUrl ?? "http://127.0.0.1:1", fetch: opts.fetch },
    { webDir: opts.webDir },
  );
  try {
    await fn({ app, db });
  } finally {
    await app.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const newRule = (over: Record<string, unknown> = {}) => ({
  name: "Ticket id",
  kind: "regex",
  pattern: "TK-[0-9]{4}",
  label: "TICKET",
  ...over,
});

test("health reports ok", () =>
  withEnv(async ({ app }) => {
    const res = await app.inject({ method: "GET", url: "/api/health" });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { status: "ok", name: "hyshys-ui" });
  }));

test("GET /api/rules lists the three built-ins as enabled", () =>
  withEnv(async ({ app }) => {
    const res = await app.inject({ method: "GET", url: "/api/rules" });
    assert.equal(res.statusCode, 200);
    const rules = res.json();
    assert.deepEqual(
      rules.map((r: { label: string }) => r.label),
      ["EMAIL", "IPV4", "PHONE"],
    );
    assert.ok(rules.every((r: { enabled: unknown; kind: string }) => r.enabled === true && r.kind === "builtin"));
  }));

test("POST /api/rules creates a regex rule that is then listed", () =>
  withEnv(async ({ app }) => {
    const created = await app.inject({ method: "POST", url: "/api/rules", payload: newRule() });
    assert.equal(created.statusCode, 201);
    assert.equal(created.json().enabled, true);
    assert.equal(created.json().label, "TICKET");

    const list = (await app.inject({ method: "GET", url: "/api/rules" })).json();
    assert.equal(list.length, 4);
    assert.equal(list[3].pattern, "TK-[0-9]{4}");
  }));

test("POST /api/rules rejects invalid input with 400", async () => {
  const cases: [string, Record<string, unknown>][] = [
    ["lowercase label", newRule({ label: "lower" })],
    ["label too long", newRule({ label: "A".repeat(25) })],
    ["builtin kind", newRule({ kind: "builtin" })],
    ["unknown kind", newRule({ kind: "fuzzy" })],
    ["empty name", newRule({ name: "" })],
    ["name over 80 chars", newRule({ name: "n".repeat(81) })],
    ["keyword over 200 chars", newRule({ kind: "keyword", pattern: "k".repeat(201) })],
    ["regex over 500 chars", newRule({ pattern: "a".repeat(501) })],
    ["invalid regex", newRule({ pattern: "(" })],
    ["lookahead", newRule({ pattern: "(?=a)b" })],
    ["negative lookahead", newRule({ pattern: "a(?!b)" })],
    ["lookbehind", newRule({ pattern: "(?<=a)b" })],
    ["negative lookbehind", newRule({ pattern: "(?<!a)b" })],
    ["back-reference", newRule({ pattern: "(a)\\1" })],
    ["named back-reference", newRule({ pattern: "(?<n>a)\\k<n>" })],
    ["enabled not boolean", newRule({ enabled: "yes" })],
  ];
  for (const [name, payload] of cases) {
    await withEnv(async ({ app }) => {
      const res = await app.inject({ method: "POST", url: "/api/rules", payload });
      assert.equal(res.statusCode, 400, name);
      assert.equal(typeof res.json().error, "string", name);
    });
  }
});

test("POST /api/rules gives the RE2 message for unsupported regex syntax", () =>
  withEnv(async ({ app }) => {
    const look = await app.inject({ method: "POST", url: "/api/rules", payload: newRule({ pattern: "(?=a)b" }) });
    assert.deepEqual(look.json(), { error: RE2_MSG });
    const backref = await app.inject({ method: "POST", url: "/api/rules", payload: newRule({ pattern: "(a)\\1" }) });
    assert.deepEqual(backref.json(), { error: RE2_MSG });
  }));

test("usesUnsupportedSyntax tells supported and unsupported patterns apart", () => {
  const cases: [string, boolean][] = [
    ["a(?=b)", true],
    ["a(?!b)", true],
    ["(?<=a)b", true],
    ["(?<!a)b", true],
    ["(a)\\1", true],
    ["(?P=name)", true],
    ["\\k<x>", true],
    ["[(?=]", false], // inside a character class: a literal
    ["\\(?=x", false], // escaped parenthesis followed by an optional quantifier
    ["\\\\1", false], // escaped backslash, then a literal 1
    ["(?<name>a)", false], // named group (not a back-reference)
    ["(?:a|b)+", false],
  ];
  for (const [pattern, expected] of cases) {
    assert.equal(usesUnsupportedSyntax(pattern), expected, pattern);
  }
});

test("POST /api/rules accepts a keyword rule with spaces", () =>
  withEnv(async ({ app }) => {
    const res = await app.inject({
      method: "POST",
      url: "/api/rules",
      payload: { name: "Codename", kind: "keyword", pattern: "Project Aurora", label: "CODENAME" },
    });
    assert.equal(res.statusCode, 201);
    assert.equal(res.json().kind, "keyword");
    assert.equal(res.json().pattern, "Project Aurora");
  }));

test("PUT /api/rules/:id can disable a built-in", () =>
  withEnv(async ({ app }) => {
    const res = await app.inject({ method: "PUT", url: "/api/rules/1", payload: { enabled: false } });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().enabled, false);
    assert.equal(res.json().kind, "builtin");
  }));

test("PUT /api/rules/:id refuses to change a built-in's pattern or name", () =>
  withEnv(async ({ app }) => {
    const pattern = await app.inject({ method: "PUT", url: "/api/rules/1", payload: { pattern: "x" } });
    assert.equal(pattern.statusCode, 400);
    const name = await app.inject({ method: "PUT", url: "/api/rules/1", payload: { enabled: false, name: "x" } });
    assert.equal(name.statusCode, 400);
  }));

test("PUT /api/rules/:id changes a custom rule's label", () =>
  withEnv(async ({ app }) => {
    await app.inject({ method: "POST", url: "/api/rules", payload: newRule() });
    const res = await app.inject({ method: "PUT", url: "/api/rules/4", payload: { label: "TICKET_ID" } });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().label, "TICKET_ID");
    assert.equal(res.json().pattern, "TK-[0-9]{4}");
  }));

test("PUT /api/rules/:id validates the new value against the rule kind", () =>
  withEnv(async ({ app }) => {
    await app.inject({ method: "POST", url: "/api/rules", payload: newRule() });
    const bad = await app.inject({ method: "PUT", url: "/api/rules/4", payload: { pattern: "(?=a)" } });
    assert.equal(bad.statusCode, 400);
    assert.equal(bad.json().error, RE2_MSG);
  }));

test("PUT /api/rules/:id returns 404 for an unknown id and 400 for an empty body", () =>
  withEnv(async ({ app }) => {
    const unknown = await app.inject({ method: "PUT", url: "/api/rules/999", payload: { enabled: true } });
    assert.equal(unknown.statusCode, 404);
    const empty = await app.inject({ method: "PUT", url: "/api/rules/1", payload: {} });
    assert.equal(empty.statusCode, 400);
    const noBody = await app.inject({ method: "PUT", url: "/api/rules/1" });
    assert.equal(noBody.statusCode, 400);
  }));

test("DELETE /api/rules/:id removes a custom rule", () =>
  withEnv(async ({ app }) => {
    await app.inject({ method: "POST", url: "/api/rules", payload: newRule() });
    const res = await app.inject({ method: "DELETE", url: "/api/rules/4" });
    assert.equal(res.statusCode, 204);
    const list = (await app.inject({ method: "GET", url: "/api/rules" })).json();
    assert.equal(list.length, 3);
  }));

test("DELETE /api/rules/:id refuses built-ins and returns 404 for unknown ids", () =>
  withEnv(async ({ app }) => {
    const builtin = await app.inject({ method: "DELETE", url: "/api/rules/1" });
    assert.equal(builtin.statusCode, 400);
    assert.equal(builtin.json().error, "built-in rules can only be disabled");
    const unknown = await app.inject({ method: "DELETE", url: "/api/rules/999" });
    assert.equal(unknown.statusCode, 404);
  }));

test("non-numeric ids are rejected with 400", () =>
  withEnv(async ({ app }) => {
    const put = await app.inject({ method: "PUT", url: "/api/rules/abc", payload: { enabled: true } });
    assert.equal(put.statusCode, 400);
    const del = await app.inject({ method: "DELETE", url: "/api/rules/1.5" });
    assert.equal(del.statusCode, 400);
  }));

test("malformed JSON gets the error shape, not the default", () =>
  withEnv(async ({ app }) => {
    const res = await app.inject({
      method: "POST",
      url: "/api/rules",
      headers: { "content-type": "application/json" },
      payload: "{not json",
    });
    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.json(), { error: "body is not valid JSON" });
  }));

function seedDebug(db: DatabaseSync): void {
  const insert = db.prepare(
    "INSERT INTO debug_events (ts, client, model, original, cleaned, matches) VALUES (?, ?, ?, ?, ?, ?)",
  );
  insert.run("2026-01-01 10:00:00", "cli", "gpt-x", '[{"role":"user","content":"a@b.c"}]', '[{"role":"user","content":"<EMAIL_1>"}]', "not-json");
  insert.run("2026-01-01 10:01:00", "cli", "gpt-x", '[{"role":"user","content":"x"}]', '[{"role":"user","content":"x"}]', "[]");
  insert.run(
    "2026-01-01 10:02:00",
    "web",
    "claude-x",
    '[{"role":"user","content":"1.2.3.4"}]',
    '[{"role":"user","content":"<IPV4_1>"}]',
    '[{"rule_id":2,"label":"IPV4","start":0,"end":7}]',
  );
}

test("GET /api/debug pages newest first and parses JSON columns", () =>
  withEnv(async ({ app, db }) => {
    seedDebug(db);
    const first = (await app.inject({ method: "GET", url: "/api/debug?limit=2" })).json();
    assert.deepEqual(
      first.items.map((i: { id: number }) => i.id),
      [3, 2],
    );
    assert.equal(first.next_before, 2);
    assert.ok(Array.isArray(first.items[0].original));
    assert.ok(Array.isArray(first.items[0].cleaned));
    assert.equal(first.items[0].matches[0].label, "IPV4");
    assert.equal(first.items[0].model, "claude-x");

    const second = (await app.inject({ method: "GET", url: "/api/debug?limit=2&before=2" })).json();
    assert.equal(second.items.length, 1);
    assert.equal(second.items[0].id, 1);
    assert.equal(second.next_before, null);
    assert.equal(second.items[0].matches, "not-json");
  }));

test("GET /api/debug rejects bad limit and before values", () =>
  withEnv(async ({ app }) => {
    for (const url of ["/api/debug?limit=0", "/api/debug?limit=abc", "/api/debug?before=x"]) {
      const res = await app.inject({ method: "GET", url });
      assert.equal(res.statusCode, 400, url);
    }
  }));

test("DELETE /api/debug removes all debug rows", () =>
  withEnv(async ({ app, db }) => {
    seedDebug(db);
    const res = await app.inject({ method: "DELETE", url: "/api/debug" });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { deleted: 3 });
    assert.deepEqual((await app.inject({ method: "GET", url: "/api/debug" })).json(), {
      items: [],
      next_before: null,
    });
  }));

test("GET /api/events pages newest first", () =>
  withEnv(async ({ app, db }) => {
    db.exec("INSERT INTO sessions (id, client) VALUES ('s1', 'cli')");
    db.exec(`INSERT INTO events (session_id, client, model, hits, status, duration_ms) VALUES
      ('s1', 'cli', 'gpt-x', 1, 200, 40),
      (NULL, 'web', 'claude-x', 2, 200, 55),
      (NULL, 'web', 'claude-x', 0, 502, 3)`);
    const first = (await app.inject({ method: "GET", url: "/api/events?limit=2" })).json();
    assert.deepEqual(
      first.items.map((i: { id: number }) => i.id),
      [3, 2],
    );
    assert.equal(first.next_before, 2);
    assert.equal(first.items[1].session_id, null);
    assert.equal(first.items[1].hits, 2);
    const rest = (await app.inject({ method: "GET", url: "/api/events?limit=2&before=2" })).json();
    assert.equal(rest.items.length, 1);
    assert.equal(rest.items[0].session_id, "s1");
    assert.equal(rest.items[0].duration_ms, 40);
    assert.equal(rest.next_before, null);
  }));

test("GET /api/stats counts events, hits, debug rows, sessions and top models", () =>
  withEnv(async ({ app, db }) => {
    db.exec("INSERT INTO sessions (id, client) VALUES ('s1', 'cli'), ('s2', 'web')");
    db.exec(`INSERT INTO events (session_id, ts, client, model, hits) VALUES
      ('s1', datetime('now'), 'cli', 'gpt-x', 1),
      (NULL, datetime('now'), 'web', 'claude-x', 2),
      (NULL, datetime('now', '-2 hours'), 'web', 'gpt-x', 4),
      (NULL, datetime('now'), 'web', '', 0)`);
    seedDebug(db);

    const stats = (await app.inject({ method: "GET", url: "/api/stats" })).json();
    assert.equal(stats.events_total, 4);
    assert.equal(stats.events_last_hour, 3);
    assert.equal(stats.hits_total, 7);
    assert.equal(stats.debug_total, 3);
    assert.equal(stats.sessions_total, 2);
    assert.deepEqual(stats.top_models, [
      { model: "gpt-x", count: 2 },
      { model: "claude-x", count: 1 },
    ]);
  }));

test("GET /api/stats on an empty database returns zeros", () =>
  withEnv(async ({ app }) => {
    const stats = (await app.inject({ method: "GET", url: "/api/stats" })).json();
    assert.equal(stats.events_total, 0);
    assert.equal(stats.hits_total, 0);
    assert.deepEqual(stats.top_models, []);
  }));

test("unknown routes keep Fastify's default 404", () =>
  withEnv(async ({ app }) => {
    const res = await app.inject({ method: "GET", url: "/api/nope" });
    assert.equal(res.statusCode, 404);
  }));

// A temp folder that stands in for ui/web/dist: one index.html is enough.
function fakeWebDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "hyshys-web-test-"));
  writeFileSync(join(dir, "index.html"), "<!doctype html><title>HysHys shell</title>");
  return dir;
}

test("GET / serves the built frontend when the web folder exists", async () => {
  const webDir = fakeWebDir();
  try {
    await withEnv(
      async ({ app }) => {
        const res = await app.inject({ method: "GET", url: "/" });
        assert.equal(res.statusCode, 200);
        assert.match(res.body, /HysHys shell/);
      },
      { webDir },
    );
  } finally {
    rmSync(webDir, { recursive: true, force: true });
  }
});

test("client-side routes fall back to index.html, unknown API paths stay JSON 404", async () => {
  const webDir = fakeWebDir();
  try {
    await withEnv(
      async ({ app }) => {
        const page = await app.inject({ method: "GET", url: "/tester", headers: { accept: "text/html" } });
        assert.equal(page.statusCode, 200);
        assert.match(page.body, /HysHys shell/);

        const api = await app.inject({ method: "GET", url: "/api/nope", headers: { accept: "text/html" } });
        assert.equal(api.statusCode, 404);
        assert.match(String(api.headers["content-type"]), /application\/json/);
        assert.deepEqual(JSON.parse(api.body), { error: "not found" });
      },
      { webDir },
    );
  } finally {
    rmSync(webDir, { recursive: true, force: true });
  }
});

// Fake proxy debug listener: records what it receives and answers {"matches":[]}.
async function fakeProxy(): Promise<{ server: Server; url: string; received: { method?: string; url?: string; body: string }[] }> {
  const received: { method?: string; url?: string; body: string }[] = [];
  const server = createServer((req: IncomingMessage, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => (body += chunk));
    req.on("end", () => {
      received.push({ method: req.method, url: req.url, body });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ matches: [] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { server, url: `http://127.0.0.1:${port}`, received };
}

test("POST /api/test relays the text to the proxy and returns its JSON", async () => {
  const proxy = await fakeProxy();
  try {
    await withEnv(
      async ({ app }) => {
        const res = await app.inject({ method: "POST", url: "/api/test", payload: { text: "hi" } });
        assert.equal(res.statusCode, 200);
        assert.deepEqual(res.json(), { matches: [] });
        assert.equal(proxy.received.length, 1);
        assert.equal(proxy.received[0].method, "POST");
        assert.equal(proxy.received[0].url, "/rules/test");
        assert.deepEqual(JSON.parse(proxy.received[0].body), { text: "hi" });
      },
      { debugUrl: proxy.url },
    );
  } finally {
    proxy.server.closeAllConnections();
    await new Promise((resolve) => proxy.server.close(resolve));
  }
});

test("POST /api/test returns 502 when the proxy is not reachable", async () => {
  const proxy = await fakeProxy();
  const url = proxy.url;
  proxy.server.closeAllConnections();
  await new Promise((resolve) => proxy.server.close(resolve));
  await withEnv(
    async ({ app }) => {
      const res = await app.inject({ method: "POST", url: "/api/test", payload: { text: "hi" } });
      assert.equal(res.statusCode, 502);
      assert.deepEqual(res.json(), { error: "proxy not reachable" });
    },
    { debugUrl: url },
  );
});

test("POST /api/test validates text", () =>
  withEnv(async ({ app }) => {
    const missing = await app.inject({ method: "POST", url: "/api/test", payload: {} });
    assert.equal(missing.statusCode, 400);
    const tooLong = await app.inject({ method: "POST", url: "/api/test", payload: { text: "x".repeat(20001) } });
    assert.equal(tooLong.statusCode, 400);
  }));
