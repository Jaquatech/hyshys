import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import { buildApp } from "./app.js";

const SCHEMA = readFileSync(new URL("../../db/schema.sql", import.meta.url), "utf8");
const CANARY = "CANARY_SECRET_PROMPT_TEXT";

async function withReportDb(
  fn: (env: { app: FastifyInstance; db: DatabaseSync }) => Promise<void>,
  env: Record<string, string | undefined> = { HYSHYS_EVENT_RETENTION_DAYS: "60", HYSHYS_DEBUG_RETENTION_HOURS: "12" },
): Promise<void> {
  const db = new DatabaseSync(":memory:");
  db.exec(SCHEMA);
  db.exec(`INSERT INTO rule_packs (id, pack, version, kind, title, reviewed, pack_json) VALUES
    (1, 'country-es', '0.1.0', 'country', 'Spain', 0, '{"pack":"country-es","countries":["ES"],"specs":[{"id":"es.dni","country":"ES","category":"NATIONAL_ID"}]}')`);
  db.exec(`INSERT INTO rules (id, name, kind, pattern, label, enabled, pack_id, spec_id, country, category) VALUES
    (1, 'Email', 'builtin', 'email', 'EMAIL', 1, NULL, NULL, NULL, NULL),
    (2, 'Person name', 'builtin', 'name', 'NAME', 0, NULL, NULL, NULL, NULL),
    (3, 'es.dni', 'builtin', 'es.dni', 'DNI', 1, 1, 'es.dni', 'ES', 'NATIONAL_ID'),
    (4, 'es.nie', 'builtin', 'es.nie', 'NIE', 0, 1, 'es.nie', 'ES', 'NATIONAL_ID')`);
  db.exec(`INSERT INTO rule_sets (id, name, all_rules, mode, sensitivity, label_mode) VALUES
    (1, 'default', 1, 'enforce', 'balanced', ''),
    (2, 'es-pilot', 0, 'shadow', 'strict', 'category')`);
  db.exec(`INSERT INTO rule_set_rules (rule_set_id, rule_id) VALUES (2, 1), (2, 3)`);
  db.exec(`INSERT INTO client_rule_sets (client, rule_set_id) VALUES ('pilot-app', 2)`);
  db.exec(`INSERT INTO audit_log (at, user, action, object, detail) VALUES
    ('2026-12-15 09:00:00', 'admin', 'rule_set.shadow', 'es-pilot', 'rule_set_id=2 mode=shadow')`);
  db.exec(`INSERT INTO events (id, ts, client, model, hits, status, rule_set, shadow) VALUES
    (1, '2026-12-15 10:00:00', 'prod-app', 'gpt-4o', 2, 200, 'default', 0),
    (2, '2026-12-15 11:00:00', 'pilot-app', 'gpt-4o', 3, 200, 'es-pilot', 1),
    (3, '2026-11-01 10:00:00', 'prod-app', 'gpt-4o', 9, 200, 'default', 0)`);
  db.exec(`INSERT INTO event_rules (event_id, rule_name, label, hits) VALUES
    (1, 'email', 'EMAIL', 2),
    (2, 'es.dni', 'NATIONAL_ID', 3),
    (3, 'email', 'EMAIL', 9)`);
  // Secret canary in debug_events must NEVER appear in the DPO report output.
  db.exec(`INSERT INTO debug_events (ts, client, model, original, cleaned, matches) VALUES
    ('2026-12-15 12:00:00', 'prod-app', 'gpt-4o', '${CANARY}', '${CANARY}', '[]')`);

  const app = buildApp({ db, debugUrl: "http://127.0.0.1:1" }, { env });
  try {
    await fn({ app, db });
  } finally {
    await app.close();
    db.close();
  }
}

test("GET /api/reports/dpo JSON reports accurate counts and never leaks prompt text", () =>
  withReportDb(async ({ app }) => {
    const res = await app.inject({
      method: "GET",
      url: "/api/reports/dpo?from=2026-12-01&to=2026-12-31&format=json",
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.includes(CANARY), false, "DPO JSON must not contain prompt text");

    const r = res.json();
    assert.match(r.statements.counts_only, /Counts only: no prompt text is stored/);
    assert.match(r.statements.pseudonymisation, /Pseudonymisation, not anonymisation/);
    assert.deepEqual(r.retention, {
      event_retention_days: 60,
      debug_retention_hours: 12,
      session_ttl_minutes: 30,
      debug_runs_stored: 1,
    });
    assert.deepEqual(r.totals, {
      requests: 2,
      enforce_requests: 1,
      shadow_requests: 1,
      hushed: 2,
      would_hush: 3,
    });
    assert.deepEqual(r.by_client_and_rule_set, [
      { client: "pilot-app", rule_set: "es-pilot", requests: 1, enforce_requests: 0, shadow_requests: 1, hushed: 0, would_hush: 3 },
      { client: "prod-app", rule_set: "default", requests: 1, enforce_requests: 1, shadow_requests: 0, hushed: 2, would_hush: 0 },
    ]);
    assert.deepEqual(r.by_category_and_country, [
      { category: "NATIONAL_ID", country: "ES", hushed: 0, would_hush: 3 },
      { category: "EMAIL", country: "GLOBAL", hushed: 2, would_hush: 0 },
    ]);
    const pilotSet = r.rule_sets.find((s: { name: string }) => s.name === "es-pilot");
    assert.equal(pilotSet.mode, "shadow");
    assert.equal(pilotSet.last_change.action, "rule_set.shadow");
    assert.equal(r.packs[0].pack, "country-es");
    assert.equal(r.packs[0].reviewed, false);
    assert.deepEqual(r.not_detected.disabled_builtins, [{ key: "name", name: "Person name", label: "NAME" }]);
    assert.equal(r.not_detected.unreviewed_packs.length, 1);
  }));

test("GET /api/reports/dpo markdown contains fixed blocks and tables without prompt text", () =>
  withReportDb(async ({ app }) => {
    const res = await app.inject({
      method: "GET",
      url: "/api/reports/dpo?from=2026-12-01&to=2026-12-31&format=md",
    });
    assert.equal(res.statusCode, 200);
    assert.match(String(res.headers["content-type"]), /text\/markdown/);
    const md = res.body;
    assert.equal(md.includes(CANARY), false);
    assert.ok(md.includes("# HysHys DPO Report"));
    assert.ok(md.includes("## Counts only: no prompt text is stored"));
    assert.ok(md.includes("## Pseudonymisation, not anonymisation"));
    assert.ok(md.includes("## What is not detected"));
    assert.ok(md.includes("| pilot-app | es-pilot | 1 | 0 | 1 | 0 | 3 |"));
    assert.ok(md.includes("| NATIONAL_ID | ES | 0 | 3 |"));
    assert.ok(md.includes("country-es"));
  }));

test("GET /api/reports/dpo CSV and parameter validation", () =>
  withReportDb(async ({ app }) => {
    const csv = await app.inject({
      method: "GET",
      url: "/api/reports/dpo?from=2026-12-01&to=2026-12-31&format=csv",
    });
    assert.equal(csv.statusCode, 200);
    assert.match(String(csv.headers["content-type"]), /text\/csv/);
    assert.equal(csv.body.includes(CANARY), false);
    assert.ok(csv.body.includes("Counts only: no prompt text is stored"));
    assert.ok(csv.body.includes("Pseudonymisation, not anonymisation"));

    for (const bad of [
      "/api/reports/dpo?format=pdf",
      "/api/reports/dpo?from=not-a-date",
      "/api/reports/dpo?from=2026-12-31&to=2026-12-01",
    ]) {
      assert.equal((await app.inject({ method: "GET", url: bad })).statusCode, 400, bad);
    }
  }));
