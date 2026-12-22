import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from "fastify";
import { buildApp } from "./app.js";
import { parseConfig } from "./routes/config-transfer.js";

const SCHEMA = readFileSync(new URL("../../db/schema.sql", import.meta.url), "utf8");
const PASSWORD = "correct-horse-1";

interface Env {
  app: FastifyInstance;
  db: DatabaseSync;
}

// A database as the proxy leaves it: a default rule set, two built-in rules and one pack rule.
function seed(db: DatabaseSync): void {
  db.exec(SCHEMA);
  db.exec(`
    INSERT INTO rule_sets (name, all_rules) VALUES ('default', 1);
    INSERT INTO rules (name, kind, pattern, label, enabled) VALUES ('email', 'builtin', 'email', 'EMAIL', 1);
    INSERT INTO rules (name, kind, pattern, label, enabled) VALUES ('phone', 'builtin', 'phone', 'PHONE', 1);
    INSERT INTO rules (name, kind, pattern, label, enabled, spec_id) VALUES ('fi.hetu', 'builtin', 'fi.hetu', 'HETU', 0, 'fi.hetu');
  `);
}

async function withEnv(fn: (env: Env) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "hyshys-config-test-"));
  const db = new DatabaseSync(join(dir, "test.db"));
  seed(db);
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

const exportOf = async (app: FastifyInstance): Promise<Record<string, unknown>> => {
  const res = await call(app, "GET", "/api/config/export");
  assert.equal(res.statusCode, 200, res.body);
  return res.json();
};

// Fills the source database with the customized parts.
async function customize(app: FastifyInstance, db: DatabaseSync): Promise<void> {
  const rule = await call(app, "POST", "/api/rules", { kind: "regex", name: "Order no", pattern: "ORD-\\d+", label: "ORDER" });
  assert.equal(rule.statusCode, 201, rule.body);
  const kw = await call(app, "POST", "/api/rules", { kind: "keyword", name: "Codenames", pattern: "Apollo\nGemini", label: "PROJECT", enabled: false });
  assert.equal(kw.statusCode, 201, kw.body);
  const sales = await call(app, "POST", "/api/rule-sets", { name: "sales", clients: ["crm-bot"] });
  assert.equal(sales.statusCode, 201, sales.body);
  const hr = await call(app, "POST", "/api/rule-sets", { name: "hr" });
  assert.equal(hr.statusCode, 201, hr.body);
  const ids = (await call(app, "GET", "/api/rules")).json() as { id: number; name: string }[];
  const idOf = (n: string) => ids.find((r) => r.name === n)!.id;
  await call(app, "PUT", `/api/rule-sets/${sales.json().id}`, { rule_ids: [idOf("email"), idOf("Order no")] });
  const route = await call(app, "POST", "/api/relay-routes", {
    id: "sales-data-api",
    name: "Sales data",
    target_url: "https://sales.example.com/in",
    rule_set_id: sales.json().id,
    require_key: true,
  });
  assert.equal(route.statusCode, 201, route.body);
  const tc = await call(app, "POST", "/api/testlab/cases", {
    name: "Sales load",
    route_id: "sales-data-api",
    message: { to: "x" },
    fields: [{ path: "to", type: "email" }],
  });
  assert.equal(tc.statusCode, 201, tc.body);
  await call(app, "PUT", "/api/settings/allowlist", { entries: ["noreply@example.com"] });
  await call(app, "PUT", "/api/settings/require-key", { enabled: true });
  db.exec("UPDATE rules SET enabled = 0 WHERE name = 'phone'");
}

test("export, import into a fresh database, export again: equal except exported_at", () =>
  withEnv(async ({ app, db }) => {
    await customize(app, db);
    const first = await exportOf(app);
    const res = await call(app, "GET", "/api/config/export");
    assert.match(String(res.headers["content-disposition"]), /^attachment; filename="hyshys-config-\d{4}-\d{2}-\d{2}\.json"$/);
    assert.equal(first.format, "hyshys-config");
    assert.equal(first.version, 1);

    await withEnv(async (target) => {
      const applied = await call(target.app, "POST", "/api/config/import/apply", first);
      assert.equal(applied.statusCode, 200, applied.body);
      assert.equal(applied.json().applied, true);
      const second = await exportOf(target.app);
      assert.deepEqual({ ...second, exported_at: "" }, { ...first, exported_at: "" });
      // A second apply of the same file changes nothing.
      const again = (await call(target.app, "POST", "/api/config/import/apply", first)).json();
      assert.deepEqual(again.changes, []);
    });
  }));

test("builtin rules export only key, kind and enabled; user rules the full definition", () =>
  withEnv(async ({ app, db }) => {
    await customize(app, db);
    const rules = (await exportOf(app)).rules as Record<string, unknown>[];
    assert.deepEqual(rules[0], { key: "email", kind: "builtin", enabled: true });
    assert.deepEqual(rules[2], { key: "fi.hetu", kind: "builtin", enabled: false });
    assert.deepEqual(rules[3], { kind: "regex", name: "Order no", pattern: "ORD-\\d+", label: "ORDER", enabled: true, stage: "pre" });
  }));

test("the export holds no key hash, key prefix, password hash or token", () =>
  withEnv(async ({ app, db }) => {
    const setup = await call(app, "POST", "/api/auth/setup", { username: "admin", password: PASSWORD });
    const admin = cookieOf(setup);
    const key = await call(app, "POST", "/api/clients/crm-bot/keys", { label: "ci" }, admin);
    assert.equal(key.statusCode, 201, key.body);
    const hash = (db.prepare("SELECT key_hash, key_prefix FROM client_keys").get() as { key_hash: string; key_prefix: string });
    const pw = (db.prepare("SELECT password_hash FROM users").get() as { password_hash: string }).password_hash;
    const tokenHash = (db.prepare("SELECT token_hash FROM user_sessions").get() as { token_hash: string }).token_hash;
    const cookieToken = admin.split("=")[1];
    db.exec("INSERT INTO sessions (id) VALUES ('sess-secret-1')");

    const res = await call(app, "GET", "/api/config/export", undefined, admin);
    assert.equal(res.statusCode, 200, res.body);
    const text = res.body;
    for (const secret of [hash.key_hash, hash.key_prefix, key.json().key as string, pw, tokenHash, cookieToken, "sess-secret-1", "scrypt$"]) {
      assert.ok(secret && !text.includes(secret), "export must not contain a secret");
    }
    assert.ok(!/key_hash|password_hash|token_hash|key_prefix/.test(text));
  }));

test("preview writes nothing, apply writes everything", () =>
  withEnv(async ({ app, db }) => {
    await customize(app, db);
    const file = await exportOf(app);
    await withEnv(async (t) => {
      const strip = async () => JSON.stringify({ ...(await exportOf(t.app)), exported_at: "" });
      const before = await strip();
      const seq = JSON.stringify(t.db.prepare("SELECT * FROM sqlite_sequence").all());
      const preview = await call(t.app, "POST", "/api/config/import/preview", file);
      assert.equal(preview.statusCode, 200, preview.body);
      const body = preview.json();
      assert.equal(body.applied, false);
      assert.equal(body.summary.rules.added, 2);
      assert.equal(body.summary.rule_sets.added, 2);
      assert.equal(body.summary.relay_routes.added, 1);
      assert.ok(
        body.changes.some((c: { section: string; kind: string; item: string }) => c.section === "relay_routes" && c.kind === "added" && c.item === "sales-data-api"),
      );
      assert.equal(await strip(), before);
      assert.equal(JSON.stringify(t.db.prepare("SELECT * FROM sqlite_sequence").all()), seq);
      assert.equal((t.db.prepare("SELECT COUNT(*) AS n FROM relay_routes").get() as { n: number }).n, 0);

      const applied = (await call(t.app, "POST", "/api/config/import/apply", file)).json();
      assert.equal(applied.applied, true);
      assert.equal(applied.summary.rules.added, 2);
      assert.equal((t.db.prepare("SELECT COUNT(*) AS n FROM relay_routes").get() as { n: number }).n, 1);
      assert.equal((t.db.prepare("SELECT COUNT(*) AS n FROM testlab_cases").get() as { n: number }).n, 1);
      assert.equal((t.db.prepare("SELECT value FROM settings WHERE key = 'require_api_key'").get() as { value: string }).value, "1");
      assert.equal((t.db.prepare("SELECT COUNT(*) AS n FROM client_keys").get() as { n: number }).n, 0);
    });
  }));

test("a changed route is reported readably", () =>
  withEnv(async ({ app, db }) => {
    await customize(app, db);
    const file = (await exportOf(app)) as { relay_routes: { target_url: string }[] };
    file.relay_routes[0].target_url = "https://other.example.com/in";
    const body = (await call(app, "POST", "/api/config/import/preview", file)).json();
    const line = body.changes.find((c: { section: string }) => c.section === "relay_routes");
    assert.equal(line.kind, "changed");
    assert.equal(line.detail, "Target URL: https://sales.example.com/in -> https://other.example.com/in");
    assert.equal(body.summary.relay_routes.changed, 1);
  }));

test("an invalid route changes nothing and answers 400 with the reason", () =>
  withEnv(async ({ app, db }) => {
    await customize(app, db);
    const file = (await exportOf(app)) as Record<string, unknown> & { relay_routes: Record<string, unknown>[]; rules: unknown[] };
    await withEnv(async (t) => {
      const bad = {
        ...file,
        relay_routes: [...file.relay_routes, { id: "bad", name: "Bad", target_url: "ftp://x" }],
      };
      for (const path of ["preview", "apply"]) {
        const res = await call(t.app, "POST", `/api/config/import/${path}`, bad);
        assert.equal(res.statusCode, 400, res.body);
        assert.match(res.json().error, /relay_routes\[1\].*http or https/);
      }
      assert.equal((t.db.prepare("SELECT COUNT(*) AS n FROM rules").get() as { n: number }).n, 3);
      assert.equal((t.db.prepare("SELECT COUNT(*) AS n FROM relay_routes").get() as { n: number }).n, 0);
    });
    // A failure while writing rolls the whole import back too.
    db.exec("CREATE UNIQUE INDEX one_route ON relay_routes(name)");
    const clash = { ...file, rules: [], relay_routes: [
      { id: "a", name: "same", target_url: "http://x.test" },
      { id: "b", name: "same", target_url: "http://y.test" },
    ] };
    const res = await call(app, "POST", "/api/config/import/apply", clash);
    assert.equal(res.statusCode, 500);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM rules WHERE kind <> 'builtin'").get() as { n: number }).n, 2);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM relay_routes").get() as { n: number }).n, 1);
  }));

test("replace semantics: missing items go, default stays, absent sections stay", () =>
  withEnv(async ({ app, db }) => {
    await customize(app, db);
    // Only rule_sets: "hr" and "sales" are not in the file, so both go; the sales route falls back to default.
    const res = await call(app, "POST", "/api/config/import/apply", {
      format: "hyshys-config",
      version: 1,
      rule_sets: [{ name: "extra", all_rules: false, rules: ["email"] }],
    });
    assert.equal(res.statusCode, 200, res.body);
    const names = (db.prepare("SELECT name FROM rule_sets ORDER BY name").all() as { name: string }[]).map((r) => r.name);
    assert.deepEqual(names, ["default", "extra"]);
    assert.equal(res.json().summary.rule_sets.removed, 2);
    assert.equal((db.prepare("SELECT all_rules FROM rule_sets WHERE name = 'default'").get() as { all_rules: number }).all_rules, 1);
    // Sections that were absent are untouched.
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM relay_routes").get() as { n: number }).n, 1);
    assert.equal((db.prepare("SELECT rule_set_id FROM relay_routes").get() as { rule_set_id: number | null }).rule_set_id, null);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM testlab_cases").get() as { n: number }).n, 1);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM rules WHERE kind <> 'builtin'").get() as { n: number }).n, 2);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM settings").get() as { n: number }).n, 2);

    // A present empty section empties it; user rules missing from the file are deleted.
    const empty = await call(app, "POST", "/api/config/import/apply", {
      format: "hyshys-config",
      version: 1,
      rules: [],
      relay_routes: [],
      testlab_cases: [],
    });
    assert.equal(empty.statusCode, 200, empty.body);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM rules WHERE kind <> 'builtin'").get() as { n: number }).n, 0);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM rules").get() as { n: number }).n, 3);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM relay_routes").get() as { n: number }).n, 0);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM testlab_cases").get() as { n: number }).n, 0);
  }));

test("unknown references are warnings and skipped; secret fields are never written", () =>
  withEnv(async ({ app, db }) => {
    const res = await call(app, "POST", "/api/config/import/apply", {
      format: "hyshys-config",
      version: 1,
      surprise: 1,
      rules: [
        { key: "no.such.rule", kind: "builtin", enabled: true },
        { key: "phone", kind: "builtin", enabled: false },
      ],
      rule_sets: [{ name: "one", all_rules: false, rules: ["email", "ghost"] }],
      client_rule_sets: [
        { client: "a", rule_set: "one" },
        { client: "b", rule_set: "missing" },
      ],
      relay_routes: [
        { id: "r1", name: "R1", target_url: "http://h.test/x", rule_set: "nope", authorization: "Bearer abc", key_hash: "zz" },
      ],
    });
    assert.equal(res.statusCode, 200, res.body);
    const body = res.json();
    const text = body.warnings.join("\n");
    assert.match(text, /unknown top-level key surprise/);
    assert.match(text, /no\.such\.rule/);
    assert.match(text, /"ghost"/);
    assert.match(text, /"missing"/);
    assert.match(text, /"nope"/);
    assert.match(text, /ignored the field authorization/);
    assert.match(text, /ignored the field key_hash/);
    assert.equal(body.summary.rules.skipped, 1);
    assert.equal(body.summary.client_rule_sets.skipped, 1);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM rule_set_rules").get() as { n: number }).n, 1);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM client_rule_sets").get() as { n: number }).n, 1);
    assert.equal((db.prepare("SELECT enabled FROM rules WHERE name = 'phone'").get() as { enabled: number }).enabled, 0);
    assert.equal((db.prepare("SELECT rule_set_id FROM relay_routes").get() as { rule_set_id: number | null }).rule_set_id, null);
    assert.ok(!JSON.stringify(db.prepare("SELECT * FROM relay_routes").all()).includes("Bearer"));
  }));

test("wrong format or version is 400 unsupported file; unknown settings keys are ignored", () =>
  withEnv(async ({ app }) => {
    for (const body of [
      { format: "other", version: 1 },
      { format: "hyshys-config", version: 2 },
      { format: "hyshys-config" },
      { version: 1 },
    ]) {
      for (const path of ["preview", "apply"]) {
        const res = await call(app, "POST", `/api/config/import/${path}`, body);
        assert.equal(res.statusCode, 400);
        assert.equal(res.json().error, "unsupported file");
      }
    }
    const ok = await call(app, "POST", "/api/config/import/apply", {
      format: "hyshys-config",
      version: 1,
      settings: { require_api_key: true, theme: "dark" },
    });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.match(ok.json().warnings.join(), /unknown key theme/);
  }));

test("a body over 5 MB is 413", () =>
  withEnv(async ({ app }) => {
    const big = JSON.stringify({ format: "hyshys-config", version: 1, pad: "x".repeat(5 * 1024 * 1024 + 10) });
    const res = await app.inject({
      method: "POST",
      url: "/api/config/import/preview",
      headers: { "content-type": "application/json", "x-requested-with": "hyshys" },
      payload: big,
    });
    assert.equal(res.statusCode, 413);
  }));

test("a viewer gets 403 on export, preview and apply", () =>
  withEnv(async ({ app }) => {
    const admin = cookieOf(await call(app, "POST", "/api/auth/setup", { username: "admin", password: PASSWORD }));
    await call(app, "POST", "/api/users", { username: "watcher", password: PASSWORD, role: "viewer" }, admin);
    const viewer = cookieOf(await call(app, "POST", "/api/auth/login", { username: "watcher", password: PASSWORD }));
    const file = { format: "hyshys-config", version: 1 };
    assert.equal((await call(app, "GET", "/api/config/export", undefined, viewer)).statusCode, 403);
    assert.equal((await call(app, "POST", "/api/config/import/preview", file, viewer)).statusCode, 403);
    assert.equal((await call(app, "POST", "/api/config/import/apply", file, viewer)).statusCode, 403);
    assert.equal((await call(app, "GET", "/api/config/export", undefined, admin)).statusCode, 200);
    assert.equal((await call(app, "POST", "/api/config/import/preview", file, admin)).statusCode, 200);
  }));

test("Nordveil demo config files are identical and parse with no warnings", () =>
  withEnv(async ({ db }) => {
    const raw = readFileSync(new URL("../../docs/demo-config.json", import.meta.url), "utf8");
    const copy = readFileSync(new URL("../../docs/demo/nordveil/hyshys-config.json", import.meta.url), "utf8");
    assert.equal(copy, raw);
    const parsed = parseConfig(db, JSON.parse(raw));
    assert.deepEqual(parsed.warnings, []);
    assert.equal(parsed.upstreams?.length, 1);
    assert.equal(parsed.model_routes?.length, 2);
    assert.equal(parsed.relay_routes?.length, 3);
    assert.equal(parsed.testlab_cases?.length, 3);
  }));
