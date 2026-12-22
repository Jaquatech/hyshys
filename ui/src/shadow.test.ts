import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import { buildApp } from "./app.js";

const SCHEMA = readFileSync(new URL("../../db/schema.sql", import.meta.url), "utf8");

async function withDb(fn: (env: { app: FastifyInstance; db: DatabaseSync }) => Promise<void>): Promise<void> {
  const db = new DatabaseSync(":memory:");
  db.exec(SCHEMA);
  db.exec(`INSERT INTO rule_sets (id, name, all_rules) VALUES (1, 'default', 1)`);
  db.exec(`INSERT INTO rules (id, name, kind, pattern, label) VALUES
    (1, 'Email', 'builtin', 'email', 'EMAIL'),
    (2, 'IPv4', 'builtin', 'ipv4', 'IPV4')`);
  const app = buildApp({ db, debugUrl: "http://127.0.0.1:1" });
  try {
    await fn({ app, db });
  } finally {
    await app.close();
    db.close();
  }
}

test("rule set mode shadow -> enforce requires confirm: true and writes audit_log", () =>
  withDb(async ({ app, db }) => {
    const created = await app.inject({
      method: "POST",
      url: "/api/rule-sets",
      payload: { name: "Pilot", mode: "shadow", rule_ids: [1], clients: ["pilot-cli"] },
    });
    assert.equal(created.statusCode, 201);
    assert.equal(created.json().mode, "shadow");
    const id = created.json().id;

    // Turning shadow -> enforce without confirm: true is refused.
    const refused = await app.inject({
      method: "PUT",
      url: `/api/rule-sets/${id}`,
      payload: { name: "Pilot", mode: "enforce", rule_ids: [1], clients: ["pilot-cli"] },
    });
    assert.equal(refused.statusCode, 400);
    assert.match(refused.json().error, /confirm: true/);

    // Still shadow in DB.
    const check = (await app.inject({ method: "GET", url: "/api/rule-sets" })).json().find((s: { id: number }) => s.id === id);
    assert.equal(check.mode, "shadow");

    // With confirm: true it switches and records audit_log.
    const ok = await app.inject({
      method: "PUT",
      url: `/api/rule-sets/${id}`,
      payload: { name: "Pilot", mode: "enforce", confirm: true, rule_ids: [1], clients: ["pilot-cli"] },
    });
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.json().mode, "enforce");

    const audits = db.prepare("SELECT action, object, detail FROM audit_log ORDER BY id").all() as {
      action: string;
      object: string;
      detail: string;
    }[];
    assert.deepEqual(
      audits.map((a) => [a.action, a.object]),
      [
        ["rule_set.shadow", "Pilot"],
        ["rule_set.enforce", "Pilot"],
      ],
    );
    assert.match(audits[1].detail, /shadow->enforce/);
  }));

test("GET /api/events returns shadow boolean and filters by ?shadow=0|1", () =>
  withDb(async ({ app, db }) => {
    db.exec(`INSERT INTO events (id, ts, client, model, hits, status, shadow) VALUES
      (1, datetime('now'), 'prod', 'gpt-4o', 2, 200, 0),
      (2, datetime('now'), 'pilot', 'gpt-4o', 3, 200, 1)`);

    const all = (await app.inject({ method: "GET", url: "/api/events" })).json().items;
    assert.equal(all[0].shadow, true);
    assert.equal(all[1].shadow, false);

    const onlyShadow = (await app.inject({ method: "GET", url: "/api/events?shadow=1" })).json().items;
    assert.deepEqual(onlyShadow.map((e: { id: number }) => e.id), [2]);

    const onlyEnforce = (await app.inject({ method: "GET", url: "/api/events?shadow=0" })).json().items;
    assert.deepEqual(onlyEnforce.map((e: { id: number }) => e.id), [1]);

    const bad = await app.inject({ method: "GET", url: "/api/events?shadow=yes" });
    assert.equal(bad.statusCode, 400);
  }));

test("GET /api/stats splits hushed vs would_hush and GET /api/shadow/summary reports details", () =>
  withDb(async ({ app, db }) => {
    db.exec(`INSERT INTO events (id, ts, client, model, hits, status, rule_set, shadow) VALUES
      (1, datetime('now', '-5 minutes'), 'prod', 'gpt-4o', 2, 200, 'default', 0),
      (2, datetime('now', '-4 minutes'), 'pilot', 'gpt-4o', 5, 200, 'Pilot', 1),
      (3, datetime('now', '-3 minutes'), 'pilot', 'gpt-4o', 1, 200, 'Pilot', 1),
      (4, datetime('now', '-30 hours'), 'pilot', 'gpt-4o', 9, 200, 'Pilot', 1)`);
    db.exec(`INSERT INTO event_rules (event_id, rule_name, label, hits) VALUES
      (1, 'email', 'EMAIL', 2),
      (2, 'email', 'EMAIL', 3),
      (2, 'ipv4', 'IPV4', 2),
      (3, 'email', 'EMAIL', 1),
      (4, 'email', 'EMAIL', 9)`);
    db.exec(`INSERT INTO shadow_rejections (event_id, rule_name, rejected) VALUES
      (2, 'fr.nir', 2),
      (3, 'fr.nir', 1)`);

    const stats = (await app.inject({ method: "GET", url: "/api/stats?hours=24" })).json();
    assert.equal(stats.events_window, 3);
    assert.equal(stats.hits_window, 2);
    assert.equal(stats.hits_total, 2);
    assert.equal(stats.shadow_events_window, 2);
    assert.equal(stats.would_hush_window, 6);
    assert.equal(stats.would_hush_total, 15);
    assert.deepEqual(stats.by_label, [{ label: "EMAIL", hits: 2 }]);
    assert.deepEqual(stats.would_hush_by_label, [
      { label: "EMAIL", hits: 4 },
      { label: "IPV4", hits: 2 },
    ]);
    assert.deepEqual(stats.would_hush_by_client, [{ client: "pilot", shadow_requests: 2, would_hush: 6 }]);

    const summary = (await app.inject({ method: "GET", url: "/api/shadow/summary?hours=24" })).json();
    assert.equal(summary.window_hours, 24);
    assert.equal(summary.events, 2);
    assert.equal(summary.hushed, 2);
    assert.equal(summary.would_hush, 6);
    assert.deepEqual(summary.by_client, [{ client: "pilot", rule_set: "Pilot", events: 2, would_hush: 6 }]);
    assert.deepEqual(summary.context_rejected, [{ rule_name: "fr.nir", rejected: 3, events: 2 }]);
    assert.deepEqual(summary.top_rules, [
      { rule_name: "email", label: "EMAIL", would_hush: 4, events: 2 },
      { rule_name: "ipv4", label: "IPV4", would_hush: 2, events: 1 },
    ]);
    assert.equal(summary.by_rule.length, 3);
  }));
