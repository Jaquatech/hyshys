import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { buildApp } from "./app.js";

// Pack rules (eu05a): rows the proxy installs from the packs, with the pack columns on `rules`.
const SCHEMA = readFileSync(new URL("../../db/schema.sql", import.meta.url), "utf8");

async function withEnv(
  fn: (env: { app: FastifyInstance; db: DatabaseSync }) => Promise<void>,
  beforeApp?: (db: DatabaseSync) => void,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "hyshys-ui-packs-"));
  const db = new DatabaseSync(join(dir, "test.db"));
  db.exec(SCHEMA);
  db.exec(`INSERT INTO rules (name, kind, pattern, label) VALUES
    ('Email address', 'builtin', 'email', 'EMAIL'),
    ('IPv4 address', 'builtin', 'ipv4', 'IPV4'),
    ('Phone number', 'builtin', 'phone', 'PHONE')`);
  beforeApp?.(db);
  const app = buildApp({ db, debugUrl: "http://127.0.0.1:1" }, {});
  try {
    await fn({ app, db });
  } finally {
    await app.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const withPackRows = (db: DatabaseSync) => {
  db.exec(`INSERT INTO rule_packs (id, pack, version, kind, title) VALUES (1, 'country-fi', '0.1.0', 'country', 'Finland')`);
  db.exec(`INSERT INTO rules (name, kind, pattern, label, enabled, pack_id, spec_id, country, category, confidence, retired, display_name, title) VALUES
    ('fi.alv', 'builtin', 'fi.alv', 'VAT', 0, 1, 'fi.alv', 'FI', 'VAT', 'high', 0, 'VAT (FI)', 'Finnish VAT number (ALV)'),
    ('fi.old', 'builtin', 'fi.old', 'OLD', 0, 1, 'fi.old', 'FI', 'VAT', 'high', 1, '', '')`);
};

const createSet = (app: FastifyInstance, payload: Record<string, unknown>) =>
  app.inject({ method: "POST", url: "/api/rule-sets", payload });

const idOf = (db: DatabaseSync, name: string) =>
  (db.prepare("SELECT id FROM rules WHERE name = ?").get(name) as { id: number }).id;

test("GET /api/rules also returns pack, country and retired (null/false for other rows)", () =>
  withEnv(async ({ app }) => {
    const list = (await app.inject({ method: "GET", url: "/api/rules" })).json() as Record<string, unknown>[];
    const email = list.find((r) => r.name === "Email address")!;
    assert.deepEqual([email.pack, email.country, email.retired], [null, null, false]);
    const alv = list.find((r) => r.name === "fi.alv")!;
    assert.deepEqual([alv.pack, alv.country, alv.retired, alv.enabled, alv.kind], ["country-fi", "FI", false, false, "builtin"]);
    assert.equal(list.find((r) => r.name === "fi.old")!.retired, true);
  }, withPackRows));

test("GET /api/rules returns display_name, title and category (null for other rows and empty values)", () =>
  withEnv(async ({ app }) => {
    const list = (await app.inject({ method: "GET", url: "/api/rules" })).json() as Record<string, unknown>[];
    const email = list.find((r) => r.name === "Email address")!;
    assert.deepEqual([email.display_name, email.title, email.category, email.confidence], [null, null, null, null]);
    const alv = list.find((r) => r.name === "fi.alv")!;
    assert.deepEqual([alv.display_name, alv.title, alv.category, alv.confidence], ["VAT (FI)", "Finnish VAT number (ALV)", "VAT", "high"]);
    const old = list.find((r) => r.name === "fi.old")!;
    assert.deepEqual([old.display_name, old.title, old.category, old.confidence], [null, null, "VAT", "high"]);
  }, withPackRows));

test("display_name and title are null against a database without those columns", () =>
  withEnv(
    async ({ app }) => {
      const list = (await app.inject({ method: "GET", url: "/api/rules" })).json() as Record<string, unknown>[];
      const alv = list.find((r) => r.name === "fi.alv")!;
      assert.deepEqual([alv.pack, alv.country, alv.display_name, alv.title, alv.category], ["country-fi", "FI", null, null, "VAT"]);
      assert.equal(list.length, 5);
    },
    (db) => {
      withPackRows(db);
      for (const c of ["display_name", "title"]) db.exec(`ALTER TABLE rules DROP COLUMN ${c}`);
    },
  ));

test("the admin API works on a database the proxy has not migrated yet", () =>
  withEnv(
    async ({ app }) => {
      const res = await app.inject({ method: "GET", url: "/api/rules" });
      assert.equal(res.statusCode, 200);
      const list = res.json() as Record<string, unknown>[];
      assert.equal(list.length, 3);
      assert.deepEqual([list[0].pack, list[0].country, list[0].retired], [null, null, false]);
      assert.deepEqual([list[0].display_name, list[0].title, list[0].category, list[0].confidence], [null, null, null, null]);
      const put = await app.inject({ method: "PUT", url: "/api/rules/1", payload: { enabled: false } });
      assert.equal(put.statusCode, 200);
      assert.equal((await createSet(app, { name: "small", rule_ids: [1] })).statusCode, 201);
    },
    (db) => {
      for (const c of ["pack_id", "spec_id", "country", "category", "confidence", "retired", "display_name", "title", "stage"]) {
        db.exec(`ALTER TABLE rules DROP COLUMN ${c}`);
      }
    },
  ));

test("a pack rule can be switched on and off, a retired one cannot be switched on", () =>
  withEnv(async ({ app, db }) => {
    const alv = idOf(db, "fi.alv");
    const on = await app.inject({ method: "PUT", url: `/api/rules/${alv}`, payload: { enabled: true } });
    assert.equal(on.statusCode, 200);
    assert.equal(on.json().enabled, true);
    assert.equal((await app.inject({ method: "PUT", url: `/api/rules/${alv}`, payload: { label: "X" } })).statusCode, 400);
    assert.equal((await app.inject({ method: "DELETE", url: `/api/rules/${alv}` })).statusCode, 400);

    const old = idOf(db, "fi.old");
    const retired = await app.inject({ method: "PUT", url: `/api/rules/${old}`, payload: { enabled: true } });
    assert.equal(retired.statusCode, 400);
    assert.equal((db.prepare("SELECT enabled FROM rules WHERE name = 'fi.old'").get() as { enabled: number }).enabled, 0);
    const off = await app.inject({ method: "PUT", url: `/api/rules/${old}`, payload: { enabled: false } });
    assert.equal(off.statusCode, 200);
  }, withPackRows));

test("a rule set takes a pack rule but refuses a retired rule it does not already hold", () =>
  withEnv(async ({ app, db }) => {
    const alv = idOf(db, "fi.alv");
    const old = idOf(db, "fi.old");
    const ok = await createSet(app, { name: "fi", rule_ids: [alv] });
    assert.equal(ok.statusCode, 201);
    assert.deepEqual(ok.json().rule_ids, [alv]);
    assert.equal((await createSet(app, { name: "bad", rule_ids: [old] })).statusCode, 400);

    // A member that was retired later may stay; adding it to another set is refused.
    const setId = ok.json().id as number;
    db.exec(`INSERT INTO rule_set_rules (rule_set_id, rule_id) VALUES (${setId}, ${old})`);
    const keep = await app.inject({ method: "PUT", url: `/api/rule-sets/${setId}`, payload: { name: "fi", rule_ids: [alv, old] } });
    assert.equal(keep.statusCode, 200);
    assert.equal((await createSet(app, { name: "other", rule_ids: [old] })).statusCode, 400);
  }, withPackRows));

// Rule stage (st02a)
const customRule = { name: "Ticket", kind: "regex", pattern: "TCK-[0-9]+", label: "TICKET" };

test("stage round trip on a custom regex rule: default pre, post, read back, pre again", () =>
  withEnv(async ({ app }) => {
    const created = await app.inject({ method: "POST", url: "/api/rules", payload: customRule });
    assert.equal(created.statusCode, 201);
    assert.equal(created.json().stage, "pre");
    const id = created.json().id;
    const post = await app.inject({ method: "PUT", url: `/api/rules/${id}`, payload: { stage: "post" } });
    assert.equal(post.statusCode, 200);
    assert.equal(post.json().stage, "post");
    const list = (await app.inject({ method: "GET", url: "/api/rules" })).json() as Record<string, unknown>[];
    assert.equal(list.find((r) => r.id === id)!.stage, "post");
    const back = await app.inject({ method: "PUT", url: `/api/rules/${id}`, payload: { stage: "pre" } });
    assert.equal(back.json().stage, "pre");
    const direct = await app.inject({ method: "POST", url: "/api/rules", payload: { ...customRule, name: "T2", stage: "post" } });
    assert.equal(direct.json().stage, "post");
    const kw = await app.inject({
      method: "POST",
      url: "/api/rules",
      payload: { name: "K", kind: "keyword", pattern: "Acme", label: "ORG", stage: "post" },
    });
    assert.equal(kw.json().stage, "post");
  }));

test("stage of a built-in or pack rule cannot be changed; same value is accepted; bad value is 400", () =>
  withEnv(async ({ app, db }) => {
    const email = idOf(db, "Email address");
    const alv = idOf(db, "fi.alv");
    for (const id of [email, alv]) {
      const res = await app.inject({ method: "PUT", url: `/api/rules/${id}`, payload: { stage: "post" } });
      assert.equal(res.statusCode, 400);
      assert.match(JSON.stringify(res.json()), /stage of this rule cannot be changed/);
      const same = await app.inject({ method: "PUT", url: `/api/rules/${id}`, payload: { stage: "pre" } });
      assert.equal(same.statusCode, 200);
      assert.equal(same.json().stage, "pre");
    }
    const bad = await app.inject({ method: "PUT", url: `/api/rules/${email}`, payload: { stage: "late" } });
    assert.equal(bad.statusCode, 400);
    const badPost = await app.inject({ method: "POST", url: "/api/rules", payload: { ...customRule, stage: "late" } });
    assert.equal(badPost.statusCode, 400);
    assert.match(JSON.stringify(badPost.json()), /stage must be pre or post/);
  }, withPackRows));

test("without the stage column rules report pre and post is refused", () =>
  withEnv(
    async ({ app }) => {
      const list = (await app.inject({ method: "GET", url: "/api/rules" })).json() as Record<string, unknown>[];
      assert.ok(list.every((r) => r.stage === "pre"));
      const post = await app.inject({ method: "POST", url: "/api/rules", payload: { ...customRule, stage: "post" } });
      assert.equal(post.statusCode, 400);
      const pre = await app.inject({ method: "POST", url: "/api/rules", payload: { ...customRule, stage: "pre" } });
      assert.equal(pre.statusCode, 201);
      const put = await app.inject({ method: "PUT", url: `/api/rules/${pre.json().id}`, payload: { stage: "post" } });
      assert.equal(put.statusCode, 400);
    },
    (db) => db.exec("ALTER TABLE rules DROP COLUMN stage"),
  ));
