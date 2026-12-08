import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import type { FastifyInstance } from "fastify";
import { buildApp } from "./app.js";
import { ruleHits, usesUnsupportedSyntax } from "./routes/rules.js";

const SCHEMA = readFileSync(new URL("../../db/schema.sql", import.meta.url), "utf8");
const RE2_MSG = "pattern uses syntax the proxy engine does not support";

interface Env {
  app: FastifyInstance;
  db: DatabaseSync;
}

// Fresh temp database per test, schema applied, built-in rules inserted.
async function withEnv(
  fn: (env: Env) => Promise<void>,
  opts: {
    debugUrl?: string;
    fetch?: typeof fetch;
    webDir?: string;
    env?: Record<string, string | undefined>;
    beforeApp?: (db: DatabaseSync) => void;
  } = {},
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "hyshys-ui-test-"));
  const db = new DatabaseSync(join(dir, "test.db"));
  db.exec(SCHEMA);
  db.exec(`INSERT INTO rules (name, kind, pattern, label) VALUES
    ('Email address', 'builtin', 'email', 'EMAIL'),
    ('IPv4 address', 'builtin', 'ipv4', 'IPV4'),
    ('Phone number', 'builtin', 'phone', 'PHONE')`);
  opts.beforeApp?.(db);
  const app = buildApp(
    { db, debugUrl: opts.debugUrl ?? "http://127.0.0.1:1", fetch: opts.fetch },
    { webDir: opts.webDir, env: opts.env },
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

test("a foreign Host header is refused with 421 before any route runs", () =>
  withEnv(async ({ app }) => {
    const res = await app.inject({ method: "GET", url: "/api/debug", headers: { host: "evil.example" } });
    assert.equal(res.statusCode, 421);
    assert.deepEqual(res.json(), { error: "host not allowed" });
    for (const host of ["127.0.0.1.evil.example", "LOCALHOST:8788", "[::1]:8788", "127.0.0.1:8788"]) {
      const r = await app.inject({ method: "GET", url: "/api/health", headers: { host } });
      assert.equal(r.statusCode, host.includes("evil") ? 421 : 200, host);
    }
  }));

test("HYSHYS_ALLOWED_HOSTS names are accepted through allowedHosts", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(SCHEMA);
  const app = buildApp({ db, debugUrl: "http://127.0.0.1:1" }, { allowedHosts: ["hyshys.lan"] });
  try {
    const ok = await app.inject({ method: "GET", url: "/api/health", headers: { host: "hyshys.lan:8788" } });
    assert.equal(ok.statusCode, 200);
    const bad = await app.inject({ method: "GET", url: "/api/health", headers: { host: "other.lan" } });
    assert.equal(bad.statusCode, 421);
  } finally {
    await app.close();
    db.close();
  }
});

test("state-changing requests from another origin are refused and change nothing", () =>
  withEnv(async ({ app, db }) => {
    const count = () => (db.prepare("SELECT COUNT(*) AS n FROM client_keys").get() as { n: number }).n;
    const post = (headers: Record<string, string>) =>
      app.inject({ method: "POST", url: "/api/clients/x/keys", headers, payload: {} });

    const refused: Record<string, string>[] = [
      { origin: "http://evil.example" },
      { origin: "null" },
      { origin: "http://127.0.0.1.evil.example:8788" },
      { "sec-fetch-site": "cross-site" },
    ];
    for (const headers of refused) {
      const res = await post(headers);
      assert.equal(res.statusCode, 403, JSON.stringify(headers));
      assert.deepEqual(res.json(), { error: "cross-origin request refused" });
    }
    assert.equal(count(), 0);

    const allowed: Record<string, string>[] = [{ origin: "http://127.0.0.1:8788" }, { origin: "http://localhost:5173" }, {}];
    for (const headers of allowed) {
      assert.equal((await post(headers)).statusCode, 201, JSON.stringify(headers));
    }
    assert.equal(count(), 3);

    const get = await app.inject({ method: "GET", url: "/api/client-keys", headers: { origin: "http://evil.example" } });
    assert.equal(get.statusCode, 200);
    assert.equal(get.headers["access-control-allow-origin"], undefined);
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

test("POST /api/test passes rule_set_id through and rejects a bad one", async () => {
  const proxy = await fakeProxy();
  try {
    await withEnv(
      async ({ app }) => {
        const ok = await app.inject({ method: "POST", url: "/api/test", payload: { text: "hi", rule_set_id: 3 } });
        assert.equal(ok.statusCode, 200);
        assert.deepEqual(JSON.parse(proxy.received[0].body), { text: "hi", rule_set_id: 3 });
        for (const bad of ["3", 1.5, 0, null]) {
          const res = await app.inject({ method: "POST", url: "/api/test", payload: { text: "hi", rule_set_id: bad } });
          assert.equal(res.statusCode, 400, `rule_set_id ${String(bad)}`);
        }
        assert.equal(proxy.received.length, 1);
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

test("GET /api/stats reports the window, a zero-filled hourly series and active sessions", () =>
  withEnv(async ({ app, db }) => {
    db.exec("INSERT INTO sessions (id, client) VALUES ('s1', 'cli'), ('s2', 'web')");
    db.exec(`INSERT INTO events (session_id, ts, client, model, upstream, hits, duration_ms, error) VALUES
      ('s1', datetime('now'), 'cli', 'gpt-x', 'api.openai.com', 2, 100, NULL),
      ('s1', datetime('now', '-10 minutes'), 'cli', 'gpt-x', 'api.openai.com', 1, 300, 'upstream_5xx'),
      ('s2', datetime('now', '-2 hours'), 'web', 'claude-x', 'api.anthropic.com', 4, 50, NULL),
      (NULL, datetime('now', '-30 hours'), 'web', 'claude-x', 'api.anthropic.com', 9, NULL, 'upstream_timeout')`);

    const day = (await app.inject({ method: "GET", url: "/api/stats" })).json();
    assert.equal(day.window_hours, 24);
    assert.equal(day.events_window, 3);
    assert.equal(day.hits_window, 7);
    assert.equal(day.errors_window, 1);
    assert.equal(day.avg_duration_ms, 150);
    assert.equal(day.sessions_active, 1);
    assert.equal(day.series.length, 24);
    assert.equal(day.series.reduce((n: number, p: { events: number }) => n + p.events, 0), 3);
    assert.ok(day.series.filter((p: { events: number }) => p.events === 0).length >= 18);
    const hour = new Date();
    hour.setUTCMinutes(0, 0, 0);
    assert.equal(day.series.at(-1).ts, hour.toISOString());

    const three = (await app.inject({ method: "GET", url: "/api/stats?hours=3" })).json();
    assert.equal(three.window_hours, 3);
    assert.equal(three.series.length, 3);
    assert.equal(three.events_window, 3);
  }));

test("GET /api/stats groups by client, upstream and label, and reports the previous window and rule errors", async () => {
  const fake = fakeRuleFetch(false);
  await withEnv(
    async ({ app, db }) => {
      db.exec(`INSERT INTO rule_sets (id, name, all_rules) VALUES (7, 'dev-tools', 0)`);
      db.exec(`INSERT INTO client_rule_sets (client, rule_set_id) VALUES ('web', 7)`);
      db.exec(`INSERT INTO client_keys (client, key_hash, key_prefix, revoked_at) VALUES
        ('cli', 'h1', 'hh_aaaaa', NULL), ('web', 'h2', 'hh_bbbbb', datetime('now'))`);
      db.exec(`INSERT INTO events (id, ts, client, model, upstream, hits, error, mode) VALUES
        (1, datetime('now', '-10 minutes'), 'cli', 'gpt-x', 'api.openai.com', 3, NULL, 'llm'),
        (2, datetime('now', '-20 minutes'), 'cli', 'gpt-x', 'api.openai.com', 1, 'upstream_5xx', 'llm'),
        (3, datetime('now', '-30 minutes'), 'web', 'claude-x', 'api.anthropic.com', 2, NULL, 'llm'),
        (4, datetime('now', '-40 minutes'), 'web', 'claude-x', 'api.anthropic.com', 9, NULL, 'relay'),
        (5, datetime('now', '-26 hours'), 'cli', 'gpt-x', 'api.openai.com', 5, 'upstream_4xx', 'llm'),
        (6, datetime('now', '-30 hours'), 'cli', 'gpt-x', 'api.openai.com', 1, NULL, 'llm'),
        (7, datetime('now', '-60 hours'), 'cli', 'gpt-x', 'api.openai.com', 8, NULL, 'llm')`);
      db.exec(`INSERT INTO event_rules (event_id, rule_name, label, hits) VALUES
        (1, 'Email address', 'EMAIL', 2), (1, 'IPv4 address', 'IPV4', 1),
        (2, 'Email address', 'EMAIL', 1), (3, 'Phone number', 'PHONE', 2),
        (4, 'Phone number', 'PHONE', 9), (5, 'Email address', 'EMAIL', 5)`);

      const day = (await app.inject({ method: "GET", url: "/api/stats" })).json();
      assert.deepEqual(day.by_client, [
        { client: "cli", requests: 2, hits: 4, errors: 1, rule_set: "default", has_key: true },
        { client: "web", requests: 2, hits: 11, errors: 0, rule_set: "dev-tools", has_key: false },
      ]);
      assert.deepEqual(day.by_upstream, [
        { upstream: "api.anthropic.com", model: "claude-x", requests: 2 },
        { upstream: "api.openai.com", model: "gpt-x", requests: 2 },
      ]);
      assert.deepEqual(day.by_label, [
        { label: "PHONE", hits: 11 },
        { label: "EMAIL", hits: 3 },
        { label: "IPV4", hits: 1 },
      ]);
      assert.deepEqual(day.previous, { events: 2, hits: 6, errors: 1, avg_duration_ms: null });
      assert.equal(day.rule_errors, 0);
    },
    { fetch: fake.fetch },
  );
});

test("relay events appear in by_client, by_label and by_upstream", () =>
  withEnv(async ({ app, db }) => {
    db.exec(`INSERT INTO events (id, ts, client, model, upstream, hits, mode, rule_set) VALUES
      (1, datetime('now', '-10 minutes'), 'cli', 'gpt-x', 'api.openai.com', 2, 'llm', NULL),
      (2, datetime('now', '-20 minutes'), 'cli', 'gpt-x', 'api.openai.com', 1, 'llm', NULL),
      (3, datetime('now', '-30 minutes'), 'powershell', 'hook', 'host.docker.internal:6101', 4, 'relay', 'relay-set'),
      (4, datetime('now', '-40 minutes'), 'powershell', 'hook', 'host.docker.internal:6101', 1, 'relay', 'relay-set'),
      (5, datetime('now', '-50 minutes'), 'curl', 'hook2', 'example.test:80', 3, 'relay', NULL),
      (6, datetime('now', '-30 hours'), 'curl', 'hook2', 'example.test:80', 5, 'relay', NULL)`);
    db.exec(`INSERT INTO event_rules (event_id, rule_name, label, hits) VALUES
      (1, 'Email address', 'EMAIL', 2), (3, 'Email address', 'EMAIL', 4), (5, 'Phone number', 'PHONE', 3),
      (6, 'Phone number', 'PHONE', 5)`);
    const day = (await app.inject({ method: "GET", url: "/api/stats" })).json();
    assert.equal(day.events_window, 5);
    assert.equal(day.by_client.reduce((n: number, c: { requests: number }) => n + c.requests, 0), day.events_window);
    assert.deepEqual(
      day.by_client.map((c: { client: string; requests: number }) => [c.client, c.requests]),
      [["cli", 2], ["powershell", 2], ["curl", 1]],
    );
    assert.equal(day.by_upstream.reduce((n: number, u: { requests: number }) => n + u.requests, 0), 5);
    assert.equal(day.by_upstream.length, 3);
    assert.deepEqual(day.by_label, [
      { label: "EMAIL", hits: 6 },
      { label: "PHONE", hits: 3 },
    ]);
    assert.equal(day.previous.events, 1);
    assert.equal(day.previous.hits, 5);
  }));

test("GET /api/stats by_client.rule_set: event name, else assignment, else default; works without the column", () =>
  withEnv(async ({ app, db }) => {
    db.exec(`INSERT INTO rule_sets (id, name, all_rules) VALUES (7, 'assigned', 0)`);
    db.exec(`INSERT INTO client_rule_sets (client, rule_set_id) VALUES ('b', 7)`);
    db.exec(`INSERT INTO events (id, ts, client, rule_set) VALUES
      (1, datetime('now', '-30 minutes'), 'a', 'old-set'),
      (2, datetime('now', '-10 minutes'), 'a', 'new-set'),
      (3, datetime('now', '-10 minutes'), 'b', NULL),
      (4, datetime('now', '-10 minutes'), 'c', NULL)`);
    const sets = async () =>
      Object.fromEntries(
        ((await app.inject({ method: "GET", url: "/api/stats" })).json().by_client as { client: string; rule_set: string }[]).map(
          (c) => [c.client, c.rule_set],
        ),
      );
    assert.deepEqual(await sets(), { a: "new-set", b: "assigned", c: "default" });
    db.exec("ALTER TABLE events DROP COLUMN rule_set");
    assert.deepEqual(await sets(), { a: "default", b: "assigned", c: "default" });
  }));

test("GET /api/stats rule_errors counts the proxy's rule build errors and is 0 when the proxy is down", async () => {
  const failing = (async () =>
    new Response(JSON.stringify({ version: 1, loaded: 2, errors: ["a", "b"] }), { status: 200 })) as unknown as typeof fetch;
  await withEnv(
    async ({ app }) => {
      assert.equal((await app.inject({ method: "GET", url: "/api/stats" })).json().rule_errors, 2);
    },
    { fetch: failing },
  );
  await withEnv(
    async ({ app }) => {
      const res = await app.inject({ method: "GET", url: "/api/stats" });
      assert.equal(res.statusCode, 200);
      assert.equal(res.json().rule_errors, 0);
    },
    { fetch: fakeRuleFetch(true).fetch },
  );
});

test("GET /api/stats rejects hours outside 1 to 720", async () => {
  for (const url of ["/api/stats?hours=0", "/api/stats?hours=999", "/api/stats?hours=abc", "/api/stats?hours=1.5"]) {
    await withEnv(async ({ app }) => {
      const res = await app.inject({ method: "GET", url });
      assert.equal(res.statusCode, 400, url);
      assert.equal(typeof res.json().error, "string", url);
    });
  }
});

test("GET /api/stats top_rules sums hits in the window and takes the label of the newest row", () =>
  withEnv(async ({ app, db }) => {
    db.exec(`INSERT INTO events (id, ts, client, model, hits) VALUES
      (1, datetime('now', '-1 minutes'), 'cli', 'gpt-x', 2),
      (2, datetime('now'), 'cli', 'gpt-x', 5),
      (3, datetime('now', '-30 hours'), 'cli', 'gpt-x', 9)`);
    db.exec(`INSERT INTO event_rules (event_id, rule_name, label, hits) VALUES
      (1, 'Email address', 'EMAIL_OLD', 2),
      (1, 'IPv4 address', 'IPV4', 1),
      (2, 'Email address', 'EMAIL', 1),
      (2, 'Phone number', 'PHONE', 4),
      (3, 'Email address', 'EMAIL', 10)`);
    const day = (await app.inject({ method: "GET", url: "/api/stats" })).json();
    assert.deepEqual(
      day.top_rules.map((r: { rule_name: string; label: string; hits: number; events: number }) => [
        r.rule_name,
        r.label,
        r.hits,
        r.events,
      ]),
      [
        ["Phone number", "PHONE", 4, 1],
        ["Email address", "EMAIL", 3, 2],
        ["IPv4 address", "IPV4", 1, 1],
      ],
    );
  }));

test("GET /api/stats upstreams group by upstream and model, count errors and average duration", () =>
  withEnv(async ({ app, db }) => {
    db.exec(`INSERT INTO events (client, model, upstream, hits, duration_ms, error) VALUES
      ('cli', 'gpt-x', 'api.openai.com', 1, 100, NULL),
      ('cli', 'gpt-x', 'api.openai.com', 0, 300, 'upstream_5xx'),
      ('web', 'claude-x', 'api.anthropic.com', 0, 50, NULL),
      (NULL, NULL, NULL, 0, NULL, 'upstream_unreachable')`);
    const day = (await app.inject({ method: "GET", url: "/api/stats" })).json();
    assert.deepEqual(
      day.upstreams.map((u: { upstream: string; model: string; count: number; errors: number; avg_ms: number | null }) => [
        u.upstream,
        u.model,
        u.count,
        u.errors,
        u.avg_ms,
      ]),
      [
        ["api.openai.com", "gpt-x", 2, 1, 200],
        ["", "", 1, 1, null],
        ["api.anthropic.com", "claude-x", 1, 0, 50],
      ],
    );
  }));

test("GET /api/sessions groups events, flags active sessions and filters with active=1", () =>
  withEnv(async ({ app, db }) => {
    db.exec("INSERT INTO sessions (id) VALUES ('s1'), ('s2'), ('s3')");
    db.exec(`INSERT INTO events (session_id, ts, client, model, upstream, hits, error) VALUES
      ('s1', datetime('now', '-5 minutes'), 'cli', 'gpt-x', 'api.openai.com', 1, 'upstream_4xx'),
      ('s1', datetime('now'), 'cli', 'claude-x', 'api.anthropic.com', 2, NULL),
      ('s2', datetime('now', '-2 hours'), 'web', 'claude-x', 'api.anthropic.com', 4, NULL),
      ('s3', '2026-01-01 10:00:00', 'web', 'gpt-x', 'api.openai.com', 0, NULL),
      (NULL, datetime('now'), 'web', 'gpt-x', 'api.openai.com', 0, NULL)`);

    const all = (await app.inject({ method: "GET", url: "/api/sessions" })).json();
    assert.deepEqual(
      all.map((s: { id: string }) => s.id),
      ["s1", "s2", "s3"],
    );
    const s1 = all[0];
    assert.equal(s1.client, "cli");
    assert.equal(s1.model, "claude-x");
    assert.equal(s1.upstream, "api.anthropic.com");
    assert.equal(s1.events, 2);
    assert.equal(s1.hits, 3);
    assert.equal(s1.errors, 1);
    assert.equal(s1.active, true);
    assert.equal(all[1].active, false);
    assert.equal(all[2].active, false);

    const active = (await app.inject({ method: "GET", url: "/api/sessions?active=1" })).json();
    assert.deepEqual(
      active.map((s: { id: string }) => s.id),
      ["s1"],
    );
    const limited = (await app.inject({ method: "GET", url: "/api/sessions?limit=2" })).json();
    assert.equal(limited.length, 2);
    const bad = await app.inject({ method: "GET", url: "/api/sessions?active=yes" });
    assert.equal(bad.statusCode, 400);
  }));

test("GET /api/events filters by client, model, session, upstream, errors and since, combined with AND", () =>
  withEnv(async ({ app, db }) => {
    db.exec("INSERT INTO sessions (id) VALUES ('s1')");
    db.exec(`INSERT INTO events (id, session_id, ts, client, model, upstream, error) VALUES
      (1, 's1', datetime('now'), 'cli', 'gpt-x', 'api.openai.com', NULL),
      (2, NULL, datetime('now'), 'web', 'claude-x', 'api.anthropic.com', 'upstream_5xx'),
      (3, 's1', datetime('now'), 'cli', 'claude-x', 'api.anthropic.com', 'upstream_timeout'),
      (4, NULL, '2026-01-01 10:00:00', 'cli', 'gpt-x', 'api.openai.com', 'upstream_4xx')`);
    const ids = async (qs: string): Promise<number[]> => {
      const res = await app.inject({ method: "GET", url: `/api/events?${qs}` });
      assert.equal(res.statusCode, 200, qs);
      return res.json().items.map((i: { id: number }) => i.id);
    };
    assert.deepEqual(await ids("client=web"), [2]);
    assert.deepEqual(await ids("model=gpt-x"), [4, 1]);
    assert.deepEqual(await ids("session=s1"), [3, 1]);
    assert.deepEqual(await ids("upstream=api.anthropic.com"), [3, 2]);
    assert.deepEqual(await ids("errors=1"), [4, 3, 2]);
    const hourAgo = encodeURIComponent(new Date(Date.now() - 3600_000).toISOString());
    assert.deepEqual(await ids(`since=${hourAgo}`), [3, 2, 1]);
    assert.deepEqual(await ids("client=cli&model=claude-x"), [3]);
    assert.deepEqual(await ids("session=s1&errors=1"), [3]);
    assert.deepEqual(await ids("client=cli&since=2026-01-01T00:00:00Z"), [4, 3, 1]);

    for (const url of ["/api/events?errors=2", "/api/events?since=yesterday", "/api/events?client=a&client=b"]) {
      const res = await app.inject({ method: "GET", url });
      assert.equal(res.statusCode, 400, url);
    }
  }));

test("GET /api/events filters by status class (ok, 4xx, 5xx, rejected), combined with other filters", () =>
  withEnv(async ({ app, db }) => {
    db.exec(`INSERT INTO events (id, client, status, error) VALUES
      (1, 'cli', 200, NULL),
      (2, 'cli', 404, 'upstream_4xx'),
      (3, 'web', 502, 'upstream_5xx'),
      (4, 'cli', NULL, 'upstream_unreachable'),
      (5, 'web', NULL, 'rejected'),
      (6, 'cli', 501, 'not_implemented')`);
    const ids = async (qs: string): Promise<number[]> => {
      const res = await app.inject({ method: "GET", url: `/api/events?${qs}` });
      assert.equal(res.statusCode, 200, qs);
      return res.json().items.map((i: { id: number }) => i.id);
    };
    assert.deepEqual(await ids("status=ok"), [1]);
    assert.deepEqual(await ids("status=4xx"), [2]);
    // 501 not_implemented is a 5xx status as well as a rejected request, so it is in both classes.
    assert.deepEqual(await ids("status=5xx"), [6, 3]);
    assert.deepEqual(await ids("status=rejected"), [6, 5]);
    assert.deepEqual(await ids("status=5xx&client=web"), [3]);
    assert.deepEqual(await ids("status=rejected&client=cli"), [6]);
    assert.deepEqual(await ids("status=4xx&errors=1"), [2]);
    assert.deepEqual(await ids("status=ok&errors=1"), []);

    for (const url of ["/api/events?status=200", "/api/events?status=constructor", "/api/events?status=ok&status=4xx"]) {
      const res = await app.inject({ method: "GET", url });
      assert.equal(res.statusCode, 400, url);
    }
  }));

test("GET /api/events returns error_detail (null when none) and hit_rules per row, without matched text", () =>
  withEnv(async ({ app, db }) => {
    db.exec(`INSERT INTO events (id, client, status, error, error_detail, hits) VALUES
      (1, 'cli', 502, 'upstream_5xx', 'upstream said: overloaded', 2),
      (2, 'cli', 200, NULL, NULL, 0)`);
    db.exec(`INSERT INTO event_rules (event_id, rule_name, label, hits) VALUES
      (1, 'email', 'EMAIL', 1),
      (1, 'ipv4', 'IPV4', 3),
      (1, 'phone', 'PHONE', 1)`);
    const res = await app.inject({ method: "GET", url: "/api/events" });
    assert.equal(res.statusCode, 200);
    const [second, first] = res.json().items;
    assert.equal(first.error_detail, "upstream said: overloaded");
    assert.equal(second.error_detail, null);
    assert.deepEqual(first.hit_rules, [
      { rule_name: "ipv4", label: "IPV4", hits: 3 },
      { rule_name: "email", label: "EMAIL", hits: 1 },
      { rule_name: "phone", label: "PHONE", hits: 1 },
    ]);
    assert.deepEqual(second.hit_rules, []);
  }));

test("GET /api/events works on a database without the error_detail column (older proxy schema)", () =>
  withEnv(
    async ({ app, db }) => {
      db.exec(`INSERT INTO events (id, client, status, error) VALUES
        (1, 'cli', 200, NULL),
        (2, 'cli', 503, 'upstream_5xx')`);
      db.exec("INSERT INTO event_rules (event_id, rule_name, label, hits) VALUES (2, 'email', 'EMAIL', 1)");
      const res = await app.inject({ method: "GET", url: "/api/events?status=5xx" });
      assert.equal(res.statusCode, 200);
      const body = res.json();
      assert.deepEqual(
        body.items.map((i: { id: number }) => i.id),
        [2],
      );
      assert.equal(body.items[0].error_detail, null);
      assert.deepEqual(body.items[0].hit_rules, [{ rule_name: "email", label: "EMAIL", hits: 1 }]);
      assert.equal(body.items.length, 1);
      assert.equal(body.next_before, null);
    },
    { beforeApp: (db) => db.exec("ALTER TABLE events DROP COLUMN error_detail") },
  ));

test("GET /api/events returns mode, route_id and rule_set for relay and llm rows", () =>
  withEnv(async ({ app, db }) => {
    db.exec(`INSERT INTO events (id, client, status, mode, route_id, rule_set) VALUES
      (1, 'cli', 200, 'relay', 'orders', 'small'),
      (2, 'cli', 200, 'llm', NULL, 'default'),
      (3, 'cli', 200, 'llm', NULL, NULL)`);
    const res = await app.inject({ method: "GET", url: "/api/events" });
    assert.equal(res.statusCode, 200);
    const [llmOld, llm, relay] = res.json().items;
    assert.deepEqual([relay.mode, relay.route_id, relay.rule_set], ["relay", "orders", "small"]);
    assert.deepEqual([llm.mode, llm.route_id, llm.rule_set], ["llm", null, "default"]);
    assert.deepEqual([llmOld.mode, llmOld.route_id, llmOld.rule_set], ["llm", null, null]);
  }));

test("GET /api/events reads rule_set as null on a database without that column", () =>
  withEnv(
    async ({ app, db }) => {
      db.exec("INSERT INTO events (id, client, status) VALUES (1, 'cli', 200)");
      const res = await app.inject({ method: "GET", url: "/api/events" });
      assert.equal(res.statusCode, 200);
      const [row] = res.json().items;
      assert.deepEqual([row.mode, row.route_id, row.rule_set], ["llm", null, null]);
    },
    // Only rule_set is dropped: relay-routes.ts already needs mode and route_id to build the app.
    { beforeApp: (db) => db.exec("ALTER TABLE events DROP COLUMN rule_set") },
  ));

// Events for the range and search tests: fixed times on 2026-01-10 (UTC), so the assertions do not depend on the clock.
const SEARCH_EVENTS = `INSERT INTO events (id, client, model, upstream, status, error, error_detail, ts) VALUES
  (1, 'cli', 'gpt-x', 'api.openai.com', 200, NULL, NULL, '2026-01-10 10:00:00'),
  (2, 'web', 'claude-x', 'api.anthropic.com', 502, 'upstream_5xx', 'Overloaded_Now', '2026-01-10 11:00:00'),
  (3, 'cli', 'claude-x', 'api.anthropic.com', NULL, 'upstream_timeout', NULL, '2026-01-10 11:30:00'),
  (4, 'CLI', 'a_b', 'api.openai.com', 404, 'upstream_4xx', NULL, '2026-01-10 12:00:00'),
  (5, 'web', NULL, NULL, NULL, 'rejected', NULL, '2026-01-10 12:00:00'),
  (6, 'web', 'axb', 'api.openai.com', 200, NULL, NULL, '2026-01-10 10:00:00'),
  (7, 'pct%', 'gpt-x', 'api.openai.com', 200, NULL, NULL, '2026-01-10 10:30:00')`;

test("GET /api/events: until is exclusive, q searches the text columns literally, status takes a list, unreachable", () =>
  withEnv(async ({ app, db }) => {
    db.exec(SEARCH_EVENTS);
    const ids = async (qs: string): Promise<number[]> => {
      const res = await app.inject({ method: "GET", url: `/api/events?${qs}` });
      assert.equal(res.statusCode, 200, qs);
      return res.json().items.map((i: { id: number }) => i.id);
    };
    assert.deepEqual(await ids("until=2026-01-10T11:30:00Z"), [7, 6, 2, 1]);
    assert.deepEqual(await ids("until=2026-01-10T11:30:00Z&q=cli"), [1]);
    assert.deepEqual(await ids("q=overloaded"), [2]);
    assert.deepEqual(await ids("q=CLI"), [4, 3, 1]);
    assert.deepEqual(await ids("q=a_b"), [4]);
    assert.deepEqual(await ids("q=%25"), [7]);
    assert.deepEqual(await ids("q=timeout"), [3]);
    assert.deepEqual(await ids("q=api.openai"), [7, 6, 4, 1]);
    assert.deepEqual(await ids("q=nothing-like-this"), []);
    assert.deepEqual(await ids("status=4xx,5xx"), [4, 2]);
    assert.deepEqual(await ids("status=unreachable"), [3]);
    assert.deepEqual(await ids("status=unreachable,rejected"), [5, 3]);
    assert.deepEqual(await ids("status=ok,unreachable&client=web"), [6]);

    for (const url of [
      `/api/events?q=${"x".repeat(101)}`,
      "/api/events?status=ok,",
      "/api/events?status=ok,bogus",
      "/api/events?until=yesterday",
    ]) {
      const res = await app.inject({ method: "GET", url });
      assert.equal(res.statusCode, 400, url);
    }
  }));

test("GET /api/events/histogram counts events per bucket by status class, zero-fills and applies the filters", () =>
  withEnv(async ({ app, db }) => {
    db.exec(`INSERT INTO events (id, client, status, error, ts) VALUES
      (1, 'cli', 200, NULL, '2026-01-10 10:10:00'),
      (2, 'web', 200, NULL, '2026-01-10 10:20:00'),
      (3, 'cli', 502, 'upstream_5xx', '2026-01-10 10:30:00'),
      (4, 'cli', 404, 'upstream_4xx', '2026-01-10 10:40:00'),
      (5, 'web', 501, 'not_implemented', '2026-01-10 10:50:00'),
      (6, 'cli', NULL, 'upstream_unreachable', '2026-01-10 11:15:00'),
      (7, 'web', 400, 'rejected', '2026-01-10 11:20:00'),
      (8, 'web', 200, NULL, '2026-01-10 11:30:00'),
      (9, 'cli', NULL, 'upstream_timeout', '2026-01-10 12:45:00'),
      (10, 'cli', 200, NULL, '2026-01-10 13:00:00'),
      (11, 'cli', 200, NULL, '2026-01-10 09:59:59')`);
    type Row = [string, number, number, number, number, number];
    const get = async (qs: string) => {
      const res = await app.inject({ method: "GET", url: `/api/events/histogram?${qs}` });
      assert.equal(res.statusCode, 200, qs);
      return res.json() as {
        bucket: string;
        buckets: { start: string; ok: number; client_error: number; server_error: number; rejected: number; unreachable: number }[];
      };
    };
    const rows = (body: Awaited<ReturnType<typeof get>>): Row[] =>
      body.buckets.map((b) => [b.start, b.ok, b.client_error, b.server_error, b.rejected, b.unreachable]);

    // Hour buckets: `until` is exclusive (event 10 at 13:00 is out), `since` inclusive (event 11 at 09:59:59 is out).
    // 501 not_implemented counts as rejected, not as a server error.
    const hours = await get("since=2026-01-10T10:00:00Z&until=2026-01-10T13:00:00Z");
    assert.equal(hours.bucket, "hour");
    assert.deepEqual(rows(hours), [
      ["2026-01-10T10:00:00.000Z", 2, 1, 1, 1, 0],
      ["2026-01-10T11:00:00.000Z", 1, 0, 0, 1, 1],
      ["2026-01-10T12:00:00.000Z", 0, 0, 0, 0, 1],
    ]);

    // Zero fill: 14:00 and 15:00 have no events but still get a bucket.
    assert.deepEqual(rows(await get("since=2026-01-10T13:00:00Z&until=2026-01-10T16:00:00Z")), [
      ["2026-01-10T13:00:00.000Z", 1, 0, 0, 0, 0],
      ["2026-01-10T14:00:00.000Z", 0, 0, 0, 0, 0],
      ["2026-01-10T15:00:00.000Z", 0, 0, 0, 0, 0],
    ]);

    // The same range with the client filter; the filters apply to the counts.
    assert.deepEqual(rows(await get("since=2026-01-10T10:00:00Z&until=2026-01-10T13:00:00Z&client=web")), [
      ["2026-01-10T10:00:00.000Z", 1, 0, 0, 1, 0],
      ["2026-01-10T11:00:00.000Z", 1, 0, 0, 1, 0],
      ["2026-01-10T12:00:00.000Z", 0, 0, 0, 0, 0],
    ]);
    assert.deepEqual(rows(await get("since=2026-01-10T10:00:00Z&until=2026-01-10T13:00:00Z&q=timeout")).at(-1), [
      "2026-01-10T12:00:00.000Z", 0, 0, 0, 0, 1,
    ]);

    // Day buckets (chosen by default for a range over 48 hours, UTC days). Event 11 is on the 10th too.
    const days = await get("since=2026-01-08T00:00:00Z&until=2026-01-11T00:00:00Z");
    assert.equal(days.bucket, "day");
    assert.deepEqual(rows(days), [
      ["2026-01-08T00:00:00.000Z", 0, 0, 0, 0, 0],
      ["2026-01-09T00:00:00.000Z", 0, 0, 0, 0, 0],
      ["2026-01-10T00:00:00.000Z", 5, 1, 1, 2, 2],
    ]);
    assert.equal((await get("since=2026-01-10T00:00:00Z&until=2026-01-12T00:00:00Z&bucket=hour")).buckets.length, 48);

    // An empty or reversed range has no buckets; a bad bucket or too many buckets is a 400.
    assert.deepEqual((await get("since=2026-01-10T10:00:00Z&until=2026-01-10T10:00:00Z")).buckets, []);
    assert.deepEqual((await get("since=2026-01-10T13:00:00Z&until=2026-01-10T10:00:00Z")).buckets, []);
    for (const url of [
      "/api/events/histogram?bucket=week",
      "/api/events/histogram?since=2000-01-01&until=2026-01-10&bucket=hour",
      "/api/events/histogram?status=ok,bogus",
      "/api/events/histogram?since=yesterday",
    ]) {
      const res = await app.inject({ method: "GET", url });
      assert.equal(res.statusCode, 400, url);
    }
  }));

test("GET /api/events and /api/events/histogram work on a database without the error_detail column", () =>
  withEnv(
    async ({ app, db }) => {
      // The seed rows without error_detail, because the column is dropped before the app is built.
      db.exec(`INSERT INTO events (id, client, model, upstream, status, error, ts) VALUES
        (1, 'cli', 'gpt-x', 'api.openai.com', 200, NULL, '2026-01-10 10:00:00'),
        (2, 'web', 'claude-x', 'api.anthropic.com', 502, 'upstream_5xx', '2026-01-10 11:00:00'),
        (3, 'cli', 'claude-x', 'api.anthropic.com', NULL, 'upstream_timeout', '2026-01-10 11:30:00')`);
      const list = await app.inject({ method: "GET", url: "/api/events?q=timeout&status=unreachable" });
      assert.equal(list.statusCode, 200);
      assert.deepEqual(list.json().items.map((i: { id: number }) => i.id), [3]);
      const hist = await app.inject({
        method: "GET",
        url: "/api/events/histogram?since=2026-01-10T10:00:00Z&until=2026-01-10T13:00:00Z&q=claude",
      });
      assert.equal(hist.statusCode, 200);
      // Events 2 and 3 have model claude-x: one server error and one unreachable.
      const counted = hist.json().buckets.reduce(
        (n: number, b: Record<string, number>) => n + b.ok + b.client_error + b.server_error + b.rejected + b.unreachable,
        0,
      );
      assert.equal(counted, 2);
    },
    { beforeApp: (db) => db.exec("ALTER TABLE events DROP COLUMN error_detail") },
  ));

test("GET /api/filters lists distinct non-empty clients, models and upstreams, sorted", () =>
  withEnv(async ({ app, db }) => {
    db.exec(`INSERT INTO events (client, model, upstream) VALUES
      ('web', 'gpt-x', 'api.openai.com'),
      ('cli', 'claude-x', 'api.anthropic.com'),
      ('cli', 'gpt-x', NULL),
      ('', '', '')`);
    db.exec(`INSERT INTO debug_events (client, model, original, cleaned, matches) VALUES
      ('api-tool', 'gpt-x', '[]', '[]', '[]'),
      ('cli', NULL, '[]', '[]', '[]')`);
    const filters = (await app.inject({ method: "GET", url: "/api/filters" })).json();
    assert.deepEqual(filters, {
      clients: ["api-tool", "cli", "web"],
      models: ["claude-x", "gpt-x"],
      upstreams: ["api.anthropic.com", "api.openai.com"],
    });
  }));

test("GET /api/debug filters by client, model, since, until, matches and q", () =>
  withEnv(async ({ app, db }) => {
    seedDebug(db);
    db.exec("UPDATE debug_events SET matches = '[]' WHERE id = 1");
    db.exec(`INSERT INTO debug_events (id, ts, client, model, original, cleaned, matches) VALUES
      (4, '2026-01-01 10:03:00', 'web', 'claude-x', '[{"role":"user","content":"50% off"}]', '[]', '[]'),
      (5, '2026-01-01 10:04:00', 'web', 'claude-x', '[{"role":"user","content":"50x off"}]', '[]', '[]')`);
    const ids = async (qs: string): Promise<number[]> => {
      const res = await app.inject({ method: "GET", url: `/api/debug?${qs}` });
      assert.equal(res.statusCode, 200, qs);
      return res.json().items.map((i: { id: number }) => i.id);
    };
    assert.deepEqual(await ids("client=cli"), [2, 1]);
    assert.deepEqual(await ids("model=claude-x"), [5, 4, 3]);
    assert.deepEqual(await ids("since=2026-01-01T10:01:00Z"), [5, 4, 3, 2]);
    assert.deepEqual(await ids("until=2026-01-01%2010:01:00"), [2, 1]);
    assert.deepEqual(await ids("matches=1"), [3]);
    assert.deepEqual(await ids("client=web&matches=1"), [3]);
    assert.deepEqual(await ids("q=A@B.C"), [1]);
    assert.deepEqual(await ids("q=50%25"), [4]);
    assert.deepEqual(await ids("q=%25"), [4]);
    assert.deepEqual(await ids("q=_"), []);

    const tooLong = await app.inject({ method: "GET", url: `/api/debug?q=${"x".repeat(101)}` });
    assert.equal(tooLong.statusCode, 400);
    const badTime = await app.inject({ method: "GET", url: "/api/debug?since=last-week" });
    assert.equal(badTime.statusCode, 400);
  }));

// Fake proxy for the read-only relays: answers the status and built-in paths, or throws when `down`.
function fakeRuleFetch(down: boolean): { fetch: typeof fetch; seen: string[] } {
  const seen: string[] = [];
  const fetchFake = (async (input: string | URL | Request) => {
    const url = String(input);
    seen.push(url);
    if (down) throw new TypeError("fetch failed");
    const body = url.endsWith("/rules/status")
      ? { version: 3, loaded: 4, errors: [], mode: "block" }
      : [{ name: "Email address", label: "EMAIL", pattern: "email", validated: true }];
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { fetch: fetchFake, seen };
}

test("ruleHits puts events in the right bucket at the edges of the window", async () => {
  await withEnv(async ({ db }) => {
    // now = 2026-01-02 00:00:00 UTC, window 12 h, 4 buckets of 3 h: starts 12:00, 15:00, 18:00, 21:00 (Jan 1).
    const now = Date.UTC(2026, 0, 2, 0, 0, 0) / 1000;
    db.exec(`INSERT INTO events (id, ts, client) VALUES
      (1, '2026-01-01 11:59:59', 'c'),  -- before the window: left out
      (2, '2026-01-01 12:00:00', 'c'),  -- first second: bucket 0
      (3, '2026-01-01 14:59:59', 'c'),  -- last second of bucket 0
      (4, '2026-01-01 15:00:00', 'c'),  -- bucket 1
      (5, '2026-01-01 23:59:59', 'c'),  -- bucket 3
      (6, '2026-01-02 00:00:00', 'c'),  -- exactly now: last bucket
      (7, '2026-01-02 00:00:01', 'c')   -- in the future: left out`);
    db.exec(`INSERT INTO event_rules (event_id, rule_name, label, hits) VALUES
      (1, 'email', 'EMAIL', 100), (2, 'email', 'EMAIL', 1), (3, 'email', 'EMAIL', 2), (4, 'email', 'EMAIL', 4),
      (5, 'email', 'EMAIL', 8), (6, 'email', 'EMAIL', 16), (7, 'email', 'EMAIL', 100), (4, 'phone', 'PHONE', 5)`);
    assert.deepEqual(ruleHits(db, 12, 4, now), { email: [3, 4, 0, 24], phone: [0, 5, 0, 0] });
    assert.deepEqual(ruleHits(db, 12, 1, now), { email: [31], phone: [5] });
  });
});

test("GET /api/rules/hits gives 12 buckets per rule by default and validates its query", async () => {
  await withEnv(async ({ app, db }) => {
    db.exec(`INSERT INTO events (id, ts, client) VALUES (1, datetime('now', '-1 minutes'), 'c'),
      (2, datetime('now', '-30 hours'), 'c')`);
    db.exec(`INSERT INTO event_rules (event_id, rule_name, label, hits) VALUES
      (1, 'email', 'EMAIL', 3), (2, 'email', 'EMAIL', 9)`);
    const res = await app.inject({ method: "GET", url: "/api/rules/hits" });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.deepEqual(Object.keys(body), ["email"]);
    assert.equal(body.email.length, 12);
    assert.equal(body.email[11], 3);
    assert.equal(body.email.reduce((a: number, b: number) => a + b, 0), 3);
    const wide = (await app.inject({ method: "GET", url: "/api/rules/hits?hours=48&buckets=2" })).json();
    assert.deepEqual(wide.email, [9, 3]);
    for (const url of ["/api/rules/hits?hours=0", "/api/rules/hits?buckets=0", "/api/rules/hits?buckets=x"]) {
      assert.equal((await app.inject({ method: "GET", url })).statusCode, 400, url);
    }
  });
});

test("GET /api/rules/status and /api/rules/builtin relay the proxy's JSON", async () => {
  const fake = fakeRuleFetch(false);
  await withEnv(
    async ({ app }) => {
      const status = await app.inject({ method: "GET", url: "/api/rules/status" });
      assert.equal(status.statusCode, 200);
      assert.deepEqual(status.json(), { version: 3, loaded: 4, errors: [], mode: "block" });
      const builtin = await app.inject({ method: "GET", url: "/api/rules/builtin" });
      assert.equal(builtin.statusCode, 200);
      assert.equal(builtin.json()[0].label, "EMAIL");
      assert.deepEqual(fake.seen, ["http://127.0.0.1:1/rules/status", "http://127.0.0.1:1/rules/builtin"]);
    },
    { fetch: fake.fetch },
  );
});

test("GET /api/rules/status and /api/rules/builtin answer 502 when the proxy is down", async () => {
  const fake = fakeRuleFetch(true);
  await withEnv(
    async ({ app }) => {
      for (const url of ["/api/rules/status", "/api/rules/builtin"]) {
        const res = await app.inject({ method: "GET", url });
        assert.equal(res.statusCode, 502, url);
        assert.deepEqual(res.json(), { error: "proxy not reachable" }, url);
      }
    },
    { fetch: fake.fetch },
  );
});

test("GET /api/rules/5 still answers 404 (the static rule paths do not catch numeric ids)", () =>
  withEnv(async ({ app }) => {
    const res = await app.inject({ method: "GET", url: "/api/rules/5" });
    assert.equal(res.statusCode, 404);
  }));

// Rule sets. The proxy seeds the default row; schema.sql does not, so tests that need it insert it.
const WITH_DEFAULT = {
  beforeApp: (db: DatabaseSync) => db.exec("INSERT INTO rule_sets (id, name, all_rules) VALUES (1, 'default', 1)"),
};

const createSet = (app: FastifyInstance, payload: Record<string, unknown>) =>
  app.inject({ method: "POST", url: "/api/rule-sets", payload });

// The list without created_at, which differs per run.
const withoutCreated = (set: Record<string, unknown>) => {
  const { created_at: _created, ...rest } = set;
  return rest;
};

test("GET /api/rule-sets synthesizes the default set when the database has no default row", () =>
  withEnv(async ({ app }) => {
    const res = await app.inject({ method: "GET", url: "/api/rule-sets" });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), [
      { id: null, name: "default", all_rules: true, rule_ids: [], clients: [], created_at: null },
    ]);
  }));

test("GET /api/rule-sets lists default first, then by name, with members and clients", () =>
  withEnv(
    async ({ app, db }) => {
      db.exec(`INSERT INTO rule_sets (id, name, all_rules) VALUES (2, 'beta', 0), (3, 'Alpha', 0), (4, 'everything', 1)`);
      db.exec("INSERT INTO rule_set_rules (rule_set_id, rule_id) VALUES (2, 3), (2, 1), (4, 2)");
      db.exec("INSERT INTO client_rule_sets (client, rule_set_id) VALUES ('agentdesk', 2)");
      const list = (await app.inject({ method: "GET", url: "/api/rule-sets" })).json();
      assert.deepEqual(
        list.map((s: { name: string }) => s.name),
        ["default", "Alpha", "beta", "everything"],
      );
      assert.deepEqual(withoutCreated(list[0]), { id: 1, name: "default", all_rules: true, rule_ids: [], clients: [] });
      assert.deepEqual(withoutCreated(list[2]), {
        id: 2,
        name: "beta",
        all_rules: false,
        rule_ids: [1, 3],
        clients: ["agentdesk"],
      });
      assert.deepEqual(list[3].rule_ids, [], "an all_rules set lists no rule ids");
    },
    WITH_DEFAULT,
  ));

test("POST /api/rule-sets creates a set with rules and clients", () =>
  withEnv(async ({ app }) => {
    const res = await createSet(app, { name: "Support", rule_ids: [3, 1], clients: ["web-ui", "agentdesk"] });
    assert.equal(res.statusCode, 201);
    assert.equal(res.json().name, "Support");
    assert.deepEqual(res.json().rule_ids, [1, 3]);
    assert.deepEqual(res.json().clients, ["agentdesk", "web-ui"]);
    assert.deepEqual(res.json().moved, []);
    const list = (await app.inject({ method: "GET", url: "/api/rule-sets" })).json();
    assert.equal(list.length, 2);
    assert.equal(list[1].name, "Support");
  }));

test("POST /api/rule-sets validates names: length, characters, reserved default and duplicates", () =>
  withEnv(async ({ app }) => {
    const bad = ["", "x".repeat(65), " padded", "trailing ", "bad/name", "default", "Default", "DEFAULT"];
    for (const name of bad) {
      const res = await createSet(app, { name });
      assert.equal(res.statusCode, 400, `name ${JSON.stringify(name)} should be refused`);
    }
    assert.equal((await createSet(app, { name: "x".repeat(64) })).statusCode, 201);
    assert.equal((await createSet(app, { name: "Support" })).statusCode, 201);
    const dup = await createSet(app, { name: "support" });
    assert.equal(dup.statusCode, 400);
    assert.equal(dup.json().error, "a rule set with this name already exists");
    const missing = await createSet(app, {});
    assert.equal(missing.statusCode, 400);
  }));

test("POST /api/rule-sets rejects unknown or malformed rule ids and bad client names, and stores nothing", () =>
  withEnv(async ({ app }) => {
    const unknown = await createSet(app, { name: "Mixed", rule_ids: [1, 9, 10] });
    assert.equal(unknown.statusCode, 400);
    assert.equal(unknown.json().error, "unknown rule ids: 9, 10");
    assert.equal((await createSet(app, { name: "Fraction", rule_ids: [1.5] })).statusCode, 400);
    assert.equal((await createSet(app, { name: "Text", rule_ids: ["abc"] })).statusCode, 400);
    assert.equal((await createSet(app, { name: "Spaced", clients: ["agent desk"] })).statusCode, 400);
    assert.equal((await createSet(app, { name: "Empty", clients: [""] })).statusCode, 400);
    assert.equal((await createSet(app, { name: "Nested", clients: [["a"]] })).statusCode, 400);
    const list = (await app.inject({ method: "GET", url: "/api/rule-sets" })).json();
    assert.deepEqual(
      list.map((s: { name: string }) => s.name),
      ["default"],
      "refused requests leave no set behind",
    );
  }));

test("POST /api/rule-sets moves a client that belonged to another set and says so", () =>
  withEnv(async ({ app }) => {
    await createSet(app, { name: "A", clients: ["agentdesk"] });
    const res = await createSet(app, { name: "B", clients: ["agentdesk"] });
    assert.equal(res.statusCode, 201);
    assert.deepEqual(res.json().moved, [{ client: "agentdesk", from: "A" }]);
    const list = (await app.inject({ method: "GET", url: "/api/rule-sets" })).json();
    assert.deepEqual(list.find((s: { name: string }) => s.name === "A").clients, []);
    assert.deepEqual(list.find((s: { name: string }) => s.name === "B").clients, ["agentdesk"]);
  }));

test("PUT /api/rule-sets/:id replaces name, members and clients in one step", () =>
  withEnv(async ({ app }) => {
    await createSet(app, { name: "A", rule_ids: [1], clients: ["x1"] });
    const res = await app.inject({
      method: "PUT",
      url: "/api/rule-sets/1",
      payload: { name: "Renamed", rule_ids: [2, 3], clients: ["y1"] },
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().name, "Renamed");
    assert.deepEqual(res.json().rule_ids, [2, 3]);
    assert.deepEqual(res.json().clients, ["y1"]);
    const cleared = await app.inject({ method: "PUT", url: "/api/rule-sets/1", payload: { name: "renamed" } });
    assert.equal(cleared.statusCode, 200, "a set may change the case of its own name");
    assert.deepEqual(cleared.json().rule_ids, []);
    assert.deepEqual(cleared.json().clients, []);
  }));

test("PUT /api/rule-sets/:id reports moved clients, and an error leaves the set unchanged", () =>
  withEnv(
    async ({ app }) => {
      await createSet(app, { name: "A", clients: ["agentdesk"] });
      await createSet(app, { name: "B", rule_ids: [1] });
      const moved = await app.inject({
        method: "PUT",
        url: "/api/rule-sets/2",
        payload: { name: "B", rule_ids: [1], clients: ["agentdesk"] },
      });
      assert.equal(moved.statusCode, 200);
      assert.deepEqual(moved.json().moved, [{ client: "agentdesk", from: "A" }]);

      const failed = await app.inject({
        method: "PUT",
        url: "/api/rule-sets/2",
        payload: { name: "Changed", rule_ids: [1, 99], clients: [] },
      });
      assert.equal(failed.statusCode, 400);
      assert.equal(failed.json().error, "unknown rule ids: 99");
      const kept = (await app.inject({ method: "GET", url: "/api/rule-sets" })).json();
      const b = kept.find((s: { id: number }) => s.id === 2);
      assert.equal(b.name, "B");
      assert.deepEqual(b.clients, ["agentdesk"]);
    },
  ));

test("PUT /api/rule-sets/:id answers 404 for unknown ids, 400 for bad ids and for a taken name", () =>
  withEnv(async ({ app }) => {
    await createSet(app, { name: "A" });
    await createSet(app, { name: "B" });
    const unknown = await app.inject({ method: "PUT", url: "/api/rule-sets/999", payload: { name: "C" } });
    assert.equal(unknown.statusCode, 404);
    const text = await app.inject({ method: "PUT", url: "/api/rule-sets/abc", payload: { name: "C" } });
    assert.equal(text.statusCode, 400);
    const fraction = await app.inject({ method: "PUT", url: "/api/rule-sets/1.5", payload: { name: "C" } });
    assert.equal(fraction.statusCode, 400);
    const taken = await app.inject({ method: "PUT", url: "/api/rule-sets/2", payload: { name: "a" } });
    assert.equal(taken.statusCode, 400);
    const noName = await app.inject({ method: "PUT", url: "/api/rule-sets/2", payload: { rule_ids: [] } });
    assert.equal(noName.statusCode, 400);
  }));

test("the default set: only its clients can change; name and rules are refused; it cannot be deleted", () =>
  withEnv(
    async ({ app }) => {
      await createSet(app, { name: "B", rule_ids: [1], clients: ["agentdesk"] });
      const put = await app.inject({ method: "PUT", url: "/api/rule-sets/1", payload: { clients: ["agentdesk"] } });
      assert.equal(put.statusCode, 200);
      assert.deepEqual(put.json().moved, [{ client: "agentdesk", from: "B" }]);
      assert.equal(put.json().all_rules, true);
      assert.deepEqual(put.json().rule_ids, []);
      assert.deepEqual(put.json().clients, [], "assigning a client to default removes its assignment");
      const list = (await app.inject({ method: "GET", url: "/api/rule-sets" })).json();
      assert.deepEqual(list.find((s: { name: string }) => s.name === "B").clients, []);

      const renamed = await app.inject({ method: "PUT", url: "/api/rule-sets/1", payload: { name: "other" } });
      assert.equal(renamed.statusCode, 400);
      const rules = await app.inject({ method: "PUT", url: "/api/rule-sets/1", payload: { rule_ids: [1] } });
      assert.equal(rules.statusCode, 400);
      const same = await app.inject({ method: "PUT", url: "/api/rule-sets/1", payload: { name: "default" } });
      assert.equal(same.statusCode, 200);
      const del = await app.inject({ method: "DELETE", url: "/api/rule-sets/1" });
      assert.equal(del.statusCode, 400);
      assert.equal(del.json().error, "the default rule set cannot be deleted");
    },
    WITH_DEFAULT,
  ));

test("DELETE /api/rule-sets/:id removes memberships and assignments; clients fall back to default", () =>
  withEnv(
    async ({ app, db }) => {
      await createSet(app, { name: "A", rule_ids: [1, 2], clients: ["agentdesk"] });
      const res = await app.inject({ method: "DELETE", url: "/api/rule-sets/1" });
      assert.equal(res.statusCode, 204);
      const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
      assert.equal(count("SELECT COUNT(*) AS n FROM rule_set_rules"), 0);
      assert.equal(count("SELECT COUNT(*) AS n FROM client_rule_sets"), 0);
      const clients = (await app.inject({ method: "GET", url: "/api/clients" })).json();
      assert.deepEqual(clients, [], "no events and no assignment left");
      assert.equal((await app.inject({ method: "DELETE", url: "/api/rule-sets/1" })).statusCode, 404);
      assert.equal((await app.inject({ method: "DELETE", url: "/api/rule-sets/abc" })).statusCode, 400);
      assert.equal((await app.inject({ method: "DELETE", url: "/api/rule-sets/1.5" })).statusCode, 400);
    },
  ));

test("a database without the default row: the default is shown read-only and other sets still work", () =>
  withEnv(async ({ app }) => {
    const created = await createSet(app, { name: "Support", clients: ["agentdesk"] });
    assert.equal(created.statusCode, 201);
    const list = (await app.inject({ method: "GET", url: "/api/rule-sets" })).json();
    assert.equal(list[0].id, null);
    assert.equal(list[0].name, "default");
    assert.equal(list[0].all_rules, true);
    assert.equal(list[1].name, "Support");
    assert.deepEqual(list[1].clients, ["agentdesk"]);
  }));

test("GET /api/clients lists names from events, debug events and assignments, with set and last seen", () =>
  withEnv(async ({ app, db }) => {
    await createSet(app, { name: "Support", clients: ["agentdesk", "ghost"] });
    db.exec(`INSERT INTO events (client, ts) VALUES
      ('agentdesk', '2026-11-20 10:00:00'), ('web', '2026-11-21 09:00:00'), ('web', '2026-11-22 08:00:00')`);
    db.exec(`INSERT INTO debug_events (client, ts, original, cleaned, matches) VALUES
      ('cli', '2026-11-23 07:00:00', '[]', '[]', '[]')`);
    const res = await app.inject({ method: "GET", url: "/api/clients" });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), [
      { name: "agentdesk", rule_set_id: 1, last_seen: "2026-11-20 10:00:00" },
      { name: "cli", rule_set_id: null, last_seen: "2026-11-23 07:00:00" },
      { name: "ghost", rule_set_id: 1, last_seen: null },
      { name: "web", rule_set_id: null, last_seen: "2026-11-22 08:00:00" },
    ]);
  }));

test("GET /api/clients returns at most 200 names", () =>
  withEnv(async ({ app, db }) => {
    db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 250)
      INSERT INTO events (client) SELECT 'c' || printf('%03d', i) FROM n`);
    const list = (await app.inject({ method: "GET", url: "/api/clients" })).json();
    assert.equal(list.length, 200);
    assert.equal(list[0].name, "c001");
  }));

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

async function createKey(app: FastifyInstance, client: string, label?: string) {
  const res = await app.inject({
    method: "POST",
    url: `/api/clients/${client}/keys`,
    payload: label === undefined ? {} : { label },
  });
  assert.equal(res.statusCode, 201);
  return res.json() as { id: number; client: string; label: string; prefix: string; created_at: string; key: string };
}

test("POST /api/clients/:client/keys returns the key once, stores only its hash and prefix", () =>
  withEnv(async ({ app, db }) => {
    const created = await createKey(app, "agentdesk", "laptop");
    assert.match(created.key, /^hh_[A-Za-z0-9_-]{43}$/);
    assert.equal(created.client, "agentdesk");
    assert.equal(created.label, "laptop");
    assert.equal(created.prefix, created.key.slice(0, 8));
    assert.ok(created.created_at);

    const row = db.prepare("SELECT key_hash, key_prefix FROM client_keys WHERE id = ?").get(created.id) as {
      key_hash: string;
      key_prefix: string;
    };
    assert.equal(row.key_hash, sha256(created.key));
    assert.equal(row.key_prefix, created.prefix);
    assert.notEqual(row.key_hash, created.key);

    const list = await app.inject({ method: "GET", url: "/api/client-keys" });
    assert.equal(list.statusCode, 200);
    assert.ok(!list.body.includes("key_hash"));
    assert.ok(!list.body.includes(sha256(created.key)));
    assert.ok(!list.body.includes(created.key));
  }));

test("POST /api/clients/:client/keys makes a new key on each call and accepts an empty body", () =>
  withEnv(async ({ app }) => {
    const first = await createKey(app, "web");
    const second = await createKey(app, "web");
    assert.notEqual(first.key, second.key);
    assert.equal(first.label, "");
    const res = await app.inject({ method: "POST", url: "/api/clients/web/keys" });
    assert.equal(res.statusCode, 201);
  }));

test("POST /api/clients/:client/keys rejects bad names and labels, and stores nothing", () =>
  withEnv(async ({ app, db }) => {
    for (const client of ["bad name", "x".repeat(65), "a%20b", "semi;colon"]) {
      const res = await app.inject({ method: "POST", url: `/api/clients/${encodeURIComponent(client)}/keys`, payload: {} });
      assert.equal(res.statusCode, 400, client);
      assert.match(res.json().error, /client must be 1 to 64 characters/);
    }
    const longLabel = await app.inject({ method: "POST", url: "/api/clients/web/keys", payload: { label: "x".repeat(65) } });
    assert.equal(longLabel.statusCode, 400);
    const notText = await app.inject({ method: "POST", url: "/api/clients/web/keys", payload: { label: 7 } });
    assert.equal(notText.statusCode, 400);
    const notObject = await app.inject({ method: "POST", url: "/api/clients/web/keys", payload: ["x"] });
    assert.equal(notObject.statusCode, 400);
    assert.ok(!notObject.body.includes("hh_"));
    const count = db.prepare("SELECT COUNT(*) AS n FROM client_keys").get() as { n: number };
    assert.equal(count.n, 0);
  }));

test("DELETE /api/client-keys/:id revokes the key; a second revoke keeps the first time", () =>
  withEnv(async ({ app, db }) => {
    const created = await createKey(app, "agentdesk");
    const first = await app.inject({ method: "DELETE", url: `/api/client-keys/${created.id}` });
    assert.equal(first.statusCode, 200);
    assert.ok(first.json().revoked_at);
    assert.ok(!first.body.includes("key_hash"));

    db.exec(`UPDATE client_keys SET revoked_at = '2026-01-01 00:00:00' WHERE id = ${created.id}`);
    const second = await app.inject({ method: "DELETE", url: `/api/client-keys/${created.id}` });
    assert.equal(second.statusCode, 200);
    assert.equal(second.json().revoked_at, "2026-01-01 00:00:00");
    const row = db.prepare("SELECT revoked_at FROM client_keys WHERE id = ?").get(created.id) as { revoked_at: string };
    assert.equal(row.revoked_at, "2026-01-01 00:00:00");
  }));

test("DELETE /api/client-keys/:id returns 404 for an unknown id and 400 for a bad one, and deletes nothing", () =>
  withEnv(async ({ app, db }) => {
    const missing = await app.inject({ method: "DELETE", url: "/api/client-keys/999" });
    assert.equal(missing.statusCode, 404);
    const bad = await app.inject({ method: "DELETE", url: "/api/client-keys/abc" });
    assert.equal(bad.statusCode, 400);
    const created = await createKey(app, "web");
    await app.inject({ method: "DELETE", url: `/api/client-keys/${created.id}` });
    const count = db.prepare("SELECT COUNT(*) AS n FROM client_keys").get() as { n: number };
    assert.equal(count.n, 1);
  }));

test("GET /api/client-keys lists clients from keys, assignments and recent events, newest key first", () =>
  withEnv(async ({ app, db }) => {
    await createSet(app, { name: "Support", clients: ["assigned"] });
    db.exec(`INSERT INTO events (client, ts) VALUES
      ('logged', datetime('now', '-1 hours')), ('logged', datetime('now', '-2 days')),
      ('logged', datetime('now', '-3 days')), ('old', datetime('now', '-60 days'))`);
    const first = await createKey(app, "logged", "one");
    const second = await createKey(app, "logged", "two");
    await app.inject({ method: "DELETE", url: `/api/client-keys/${first.id}` });
    db.exec(`UPDATE client_keys SET last_used_at = datetime('now', '-5 minutes') WHERE id = ${second.id}`);

    const res = await app.inject({ method: "GET", url: "/api/client-keys" });
    assert.equal(res.statusCode, 200);
    const list = res.json() as {
      name: string;
      rule_set: string;
      requests_24h: number;
      last_used_at: string | null;
      keys: { id: number; prefix: string; revoked_at: string | null; last_used_at: string | null }[];
    }[];
    assert.deepEqual(
      list.map((c) => c.name),
      ["assigned", "logged"],
    );

    const assigned = list[0];
    assert.equal(assigned.rule_set, "Support");
    assert.equal(assigned.requests_24h, 0);
    assert.equal(assigned.last_used_at, null);
    assert.deepEqual(assigned.keys, []);

    const logged = list[1];
    assert.equal(logged.rule_set, "default");
    assert.equal(logged.requests_24h, 1);
    assert.equal(logged.keys.length, 2);
    assert.equal(logged.keys[0].id, second.id);
    assert.equal(logged.keys[1].id, first.id);
    assert.equal(logged.keys[0].revoked_at, null);
    assert.ok(logged.keys[1].revoked_at);
    assert.equal(logged.keys[0].prefix, second.prefix);
    assert.equal(logged.last_used_at, logged.keys[0].last_used_at);
    assert.ok(!res.body.includes("key_hash"));
    assert.ok(!res.body.includes(second.key));
  }));

test("GET /api/client-keys gives hourly: 24 counts, oldest first, current hour last", () =>
  withEnv(async ({ app, db }) => {
    db.exec(`INSERT INTO events (client, ts) VALUES
      ('busy', datetime('now', '-10 minutes')), ('busy', datetime('now', '-20 minutes')),
      ('busy', datetime('now', '-3 hours', '-5 minutes')), ('busy', datetime('now', '-30 hours')),
      ('quiet', datetime('now', '-23 hours', '-30 minutes'))`);
    const res = await app.inject({ method: "GET", url: "/api/client-keys" });
    const list = res.json() as { name: string; requests_24h: number; hourly: number[] }[];
    const busy = list.find((c) => c.name === "busy")!;
    assert.equal(busy.hourly.length, 24);
    assert.equal(busy.hourly.reduce((a, b) => a + b, 0), busy.requests_24h);
    assert.equal(busy.hourly[23] + busy.hourly[22], 2);
    assert.equal(busy.hourly[19] + busy.hourly[20], 1);
    const quiet = list.find((c) => c.name === "quiet")!;
    assert.equal(quiet.hourly.length, 24);
    assert.ok(quiet.hourly[0] >= 0);
    assert.equal(quiet.hourly.reduce((a, b) => a + b, 0), 1);
  }));

test("GET /api/version has a system block with plain settings only", () =>
  withEnv(
    async ({ app }) => {
      const res = await app.inject({ method: "GET", url: "/api/version" });
      const system = res.json().system as Record<string, unknown>;
      assert.deepEqual(Object.keys(system).sort(), [
        "db_bytes",
        "debug_addr",
        "live_addr",
        "retention_days",
        "retention_hours",
        "ui_addr",
        "upstream_host",
      ]);
      assert.equal(system.live_addr, "127.0.0.1:9001");
      assert.equal(system.debug_addr, "127.0.0.1:8790");
      assert.equal(system.upstream_host, "llm.example.com:8443");
      assert.equal(system.retention_hours, 48);
      assert.equal(system.retention_days, 2);
      assert.equal(typeof system.db_bytes, "number");
      assert.ok(!res.body.includes("sk-secret"));
      assert.ok(!res.body.includes("user:pw"));
    },
    {
      env: {
        HYSHYS_ADDR: "127.0.0.1:9001",
        HYSHYS_UPSTREAM: "https://user:pw@llm.example.com:8443/v1",
        HYSHYS_UPSTREAM_KEY: "sk-secret",
        HYSHYS_CLIENT_KEYS: "sk-secret=bot",
        HYSHYS_DEBUG_RETENTION_HOURS: "48",
      },
    },
  ));

test("GET /api/client-keys lists a client that only has recent events", () =>
  withEnv(async ({ app, db }) => {
    db.exec(`INSERT INTO events (client, ts) VALUES ('fresh', datetime('now', '-1 days')), ('stale', datetime('now', '-45 days'))`);
    const list = (await app.inject({ method: "GET", url: "/api/client-keys" })).json() as { name: string }[];
    assert.deepEqual(
      list.map((c) => c.name),
      ["fresh"],
    );
  }));

test("allow list: empty by default, PUT trims and dedupes, strict body", () =>
  withEnv(async ({ app }) => {
    const initial = await app.inject({ method: "GET", url: "/api/settings/allowlist" });
    assert.deepEqual(initial.json(), { entries: [] });

    const put = await app.inject({
      method: "PUT",
      url: "/api/settings/allowlist",
      payload: { entries: [" Acme Oy ", "", "acme oy", "Matti Meikäläinen"] },
    });
    assert.equal(put.statusCode, 200);
    assert.deepEqual(put.json(), { entries: ["Acme Oy", "Matti Meikäläinen"] });
    const read = await app.inject({ method: "GET", url: "/api/settings/allowlist" });
    assert.deepEqual(read.json(), { entries: ["Acme Oy", "Matti Meikäläinen"] });

    const cleared = await app.inject({ method: "PUT", url: "/api/settings/allowlist", payload: { entries: [] } });
    assert.deepEqual(cleared.json(), { entries: [] });

    const bad: unknown[] = [{}, { entries: "a" }, { entries: [1] }, { entries: ["a"], extra: 1 }, { entries: ["x".repeat(201)] }];
    for (const payload of bad) {
      const res = await app.inject({ method: "PUT", url: "/api/settings/allowlist", payload: payload as object });
      assert.equal(res.statusCode, 400, JSON.stringify(payload));
    }
  }));

test("keyword rule takes one phrase per line (a deny list)", () =>
  withEnv(async ({ app }) => {
    const ok = await app.inject({
      method: "POST",
      url: "/api/rules",
      payload: newRule({ kind: "keyword", pattern: "Acme Oy\nGlobex Ltd\n\n" + "k".repeat(200) }),
    });
    assert.equal(ok.statusCode, 201);
    assert.equal(ok.json().pattern, "Acme Oy\nGlobex Ltd\n\n" + "k".repeat(200));
    for (const pattern of ["\n \n", "fine\n" + "k".repeat(201)]) {
      const res = await app.inject({ method: "POST", url: "/api/rules", payload: newRule({ kind: "keyword", pattern }) });
      assert.equal(res.statusCode, 400, pattern.slice(0, 20));
    }
  }));

test("require API key switch: default off, PUT then GET, strict body", () =>
  withEnv(async ({ app }) => {
    const initial = await app.inject({ method: "GET", url: "/api/settings/require-key" });
    assert.equal(initial.statusCode, 200);
    assert.deepEqual(initial.json(), { enabled: false });

    const on = await app.inject({ method: "PUT", url: "/api/settings/require-key", payload: { enabled: true } });
    assert.equal(on.statusCode, 200);
    assert.deepEqual(on.json(), { enabled: true, active_keys: 0 });
    const read = await app.inject({ method: "GET", url: "/api/settings/require-key" });
    assert.deepEqual(read.json(), { enabled: true });

    const off = await app.inject({ method: "PUT", url: "/api/settings/require-key", payload: { enabled: false } });
    assert.equal(off.statusCode, 200);
    assert.deepEqual(off.json(), { enabled: false });
    const back = await app.inject({ method: "GET", url: "/api/settings/require-key" });
    assert.deepEqual(back.json(), { enabled: false });

    const badBodies: string[] = [
      '{}',
      '{"enabled":"true"}',
      '{"enabled":1}',
      '{"enabled":true,"extra":1}',
      "[true]",
      '"on"',
    ];
    for (const payload of badBodies) {
      const bad = await app.inject({
        method: "PUT",
        url: "/api/settings/require-key",
        payload,
        headers: { "content-type": "application/json" },
      });
      assert.equal(bad.statusCode, 400, `payload ${JSON.stringify(payload)} must be refused`);
    }
  }));

test("require API key switch: enabling reports active keys, revoked keys are not counted", () =>
  withEnv(async ({ app, db }) => {
    db.exec(`INSERT INTO client_keys (client, key_hash, key_prefix) VALUES
      ('agentdesk', 'h1', 'hh_aaaaa'),
      ('reporter', 'h2', 'hh_bbbbb')`);
    db.exec(`INSERT INTO client_keys (client, key_hash, key_prefix, revoked_at) VALUES
      ('gone', 'h3', 'hh_ccccc', datetime('now'))`);
    const on = await app.inject({ method: "PUT", url: "/api/settings/require-key", payload: { enabled: true } });
    assert.deepEqual(on.json(), { enabled: true, active_keys: 2 });
  }));
