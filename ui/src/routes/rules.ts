import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { badRequest, notFound, objectBody, parseId, readString } from "../http.js";
import { hasStageColumn, ruleColumns } from "../pack-columns.js";
import { readHours } from "./stats.js";

interface RuleRow {
  id: number;
  name: string;
  kind: string;
  pattern: string;
  label: string;
  enabled: number;
  pack: string | null; // pack id of a pack rule, else null
  country: string | null;
  retired: number; // 1: the spec is gone from every pack (the proxy keeps the row)
  display_name: string | null; // pack rule: list name from the spec; '' or NULL when none
  title: string | null; // pack rule: the spec's English title
  category: string | null; // pack rule: the spec's category (NATIONAL_ID, VAT ...)
  confidence: string | null; // pack rule: high, medium, or low
  stage: string; // "pre" or "post"
}

const LABEL_RE = /^[A-Z][A-Z0-9_]{0,23}$/;
const UNSUPPORTED = "pattern uses syntax the proxy engine does not support";
const EDITABLE = ["name", "pattern", "label", "enabled", "stage"];

const toRule = (r: RuleRow) => ({
  id: r.id,
  name: r.name,
  kind: r.kind,
  pattern: r.pattern,
  label: r.label,
  enabled: r.enabled !== 0,
  pack: r.pack ?? null,
  country: r.country ?? null,
  retired: r.retired === 1,
  display_name: r.display_name || null,
  title: r.title || null,
  category: r.category || null,
  confidence: r.confidence || null,
  stage: r.stage === "post" ? "post" : "pre",
});

export function validateName(v: unknown): string {
  if (typeof v !== "string" || v.length < 1 || v.length > 80) {
    throw badRequest("name must be 1 to 80 characters");
  }
  return v;
}

export function validateLabel(v: unknown): string {
  if (typeof v !== "string" || !LABEL_RE.test(v)) {
    throw badRequest("label must start with A-Z and use only A-Z, 0-9, _ (max 24 characters)");
  }
  return v;
}

export function validateStage(v: unknown): "pre" | "post" {
  if (v !== "pre" && v !== "post") throw badRequest("stage must be pre or post");
  return v;
}

// An older database has no stage column until the proxy has migrated it; "post" cannot be stored before that.
function requireStageColumn(db: DatabaseSync, stage: string): void {
  if (stage === "post" && !hasStageColumn(db)) {
    throw badRequest("the database has no stage column yet: start the proxy once so it can migrate, then retry");
  }
}

export function validateEnabled(v: unknown): boolean {
  if (typeof v !== "boolean") throw badRequest("enabled must be true or false");
  return v;
}

// The proxy uses Go's RE2 engine, which rejects lookaround and back-references.
// Scans the pattern so that escaped characters such as `\(` are not misread.
export function usesUnsupportedSyntax(pattern: string): boolean {
  let inClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "\\") {
      const next = pattern[i + 1];
      if (next !== undefined && next >= "1" && next <= "9") return true; // back-reference
      if (next === "k" && pattern[i + 2] === "<") return true; // named back-reference
      i++; // skip the escaped character
      continue;
    }
    if (inClass) {
      if (c === "]") inClass = false;
      continue;
    }
    if (c === "[") {
      inClass = true;
      continue;
    }
    if (c === "(" && pattern[i + 1] === "?") {
      const rest = pattern.slice(i + 2, i + 4);
      if (rest.startsWith("=") || rest.startsWith("!") || rest.startsWith("<=") || rest.startsWith("<!")) {
        return true; // lookahead / lookbehind
      }
      if (rest.startsWith("P=")) return true; // named back-reference (Python style)
    }
  }
  return false;
}

// A keyword pattern is a deny list: one phrase per line (each at most 200 characters), at most 20000 characters in all.
const MAX_KEYWORD_PATTERN = 20000;
const MAX_PHRASE = 200;

export function validatePattern(kind: string, v: unknown): string {
  if (kind === "keyword") {
    if (typeof v !== "string" || v.length > MAX_KEYWORD_PATTERN) {
      throw badRequest(`pattern must be at most ${MAX_KEYWORD_PATTERN} characters`);
    }
    const phrases = v.split("\n").map((p) => p.trim()).filter((p) => p !== "");
    if (phrases.length < 1) throw badRequest(`pattern must be 1 to ${MAX_PHRASE} characters per phrase`);
    if (phrases.some((p) => p.length > MAX_PHRASE)) {
      throw badRequest(`each phrase must be at most ${MAX_PHRASE} characters`);
    }
    return v;
  }
  const max = 500;
  if (typeof v !== "string" || v.length < 1 || v.length > max) {
    throw badRequest(`pattern must be 1 to ${max} characters`);
  }
  if (kind === "regex") {
    try {
      new RegExp(v);
    } catch {
      throw badRequest("pattern is not a valid regular expression");
    }
    if (usesUnsupportedSyntax(v)) throw badRequest(UNSUPPORTED);
  }
  return v;
}

const DEFAULT_BUCKETS = 12;
const MAX_BUCKETS = 96;

// `buckets` is optional (default 12); anything other than a whole number from 1 to 96 is a 400.
export function readBuckets(query: unknown): number {
  const raw = readString(query, "buckets", 10);
  if (raw === undefined) return DEFAULT_BUCKETS;
  const n = Number(raw);
  if (!/^\d+$/.test(raw) || n < 1 || n > MAX_BUCKETS) {
    throw badRequest(`buckets must be a whole number from 1 to ${MAX_BUCKETS}`);
  }
  return n;
}

// Hits per rule over the window (nowSec - hours h, nowSec], split into `buckets` equal slices, oldest first.
// One GROUP BY over event_rules joined with events.ts. Slice k covers [start + k*w, start + (k+1)*w); an event at
// `nowSec` itself falls in the last slice. Rules without hits are absent.
export function ruleHits(
  db: DatabaseSync,
  hours: number,
  buckets: number,
  nowSec: number,
): Record<string, number[]> {
  const span = hours * 3600;
  const start = nowSec - span;
  const rows = db
    .prepare(
      "SELECT er.rule_name AS name, " +
        "MIN(CAST((CAST(strftime('%s', e.ts) AS INTEGER) - ?1) * ?3 / ?2 AS INTEGER), ?3 - 1) AS bucket, " +
        "SUM(er.hits) AS hits FROM event_rules er JOIN events e ON e.id = er.event_id " +
        "WHERE CAST(strftime('%s', e.ts) AS INTEGER) >= ?1 AND CAST(strftime('%s', e.ts) AS INTEGER) <= ?4 " +
        "GROUP BY er.rule_name, bucket",
    )
    .all(start, span, buckets, nowSec) as unknown as { name: string; bucket: number; hits: number }[];
  const out: Record<string, number[]> = {};
  for (const row of rows) {
    const series = (out[row.name] ??= new Array<number>(buckets).fill(0));
    series[row.bucket] = row.hits;
  }
  return out;
}

export function registerRules(app: FastifyInstance, db: DatabaseSync): void {
  // Prepared per call: the pack columns may appear while the API runs (the proxy migrates the file on start).
  const list = () => {
    const c = ruleColumns(db);
    return db.prepare(`SELECT ${c.select} FROM ${c.from} ORDER BY r.id`);
  };
  const find = (id: number) => {
    const c = ruleColumns(db);
    return db.prepare(`SELECT ${c.select} FROM ${c.from} WHERE r.id = ?`).get(id);
  };
  const insert = db.prepare("INSERT INTO rules (name, kind, pattern, label, enabled) VALUES (?, ?, ?, ?, ?)");
  const update = db.prepare(
    "UPDATE rules SET name = COALESCE(?, name), pattern = COALESCE(?, pattern), " +
      "label = COALESCE(?, label), enabled = COALESCE(?, enabled) WHERE id = ?",
  );
  const remove = db.prepare("DELETE FROM rules WHERE id = ?");

  const get = (id: number): RuleRow => {
    const row = find(id) as unknown as RuleRow | undefined;
    if (!row) throw notFound("rule not found");
    return row;
  };

  app.get("/api/rules", async () => (list().all() as unknown as RuleRow[]).map(toRule));

  app.get("/api/rules/hits", async (req) =>
    ruleHits(db, readHours(req.query), readBuckets(req.query), Math.floor(Date.now() / 1000)),
  );

  app.post("/api/rules", async (req, reply) => {
    const body = objectBody(req.body);
    if (body.kind !== "regex" && body.kind !== "keyword") {
      throw badRequest("kind must be regex or keyword");
    }
    const name = validateName(body.name);
    const label = validateLabel(body.label);
    const pattern = validatePattern(body.kind, body.pattern);
    const enabled = body.enabled === undefined ? true : validateEnabled(body.enabled);
    const stage = body.stage === undefined ? "pre" : validateStage(body.stage);
    requireStageColumn(db, stage);
    const result = hasStageColumn(db)
      ? db
          .prepare("INSERT INTO rules (name, kind, pattern, label, enabled, stage) VALUES (?, ?, ?, ?, ?, ?)")
          .run(name, body.kind, pattern, label, enabled ? 1 : 0, stage)
      : insert.run(name, body.kind, pattern, label, enabled ? 1 : 0);
    reply.code(201);
    return toRule(get(Number(result.lastInsertRowid)));
  });

  app.put<{ Params: { id: string } }>("/api/rules/:id", async (req) => {
    const id = parseId(req.params.id);
    const body = objectBody(req.body);
    const fields = Object.keys(body);
    if (fields.length === 0) throw badRequest("body must set at least one field");
    for (const field of fields) {
      if (!EDITABLE.includes(field)) throw badRequest(`field ${field} cannot be changed`);
    }

    const row = get(id);
    const stage = Object.hasOwn(body, "stage") ? validateStage(body.stage) : null;
    // A built-in or pack rule keeps the engine's stage: sending the value it already has is accepted.
    if (row.kind === "builtin" && stage !== null && stage !== row.stage) {
      throw badRequest("stage of this rule cannot be changed");
    }
    if (row.kind === "builtin" && fields.some((f) => f !== "enabled" && f !== "stage")) {
      throw badRequest("built-in rules can only be enabled or disabled");
    }
    const writeStage = row.kind === "builtin" ? null : stage;
    if (writeStage !== null) requireStageColumn(db, writeStage);

    const name = Object.hasOwn(body, "name") ? validateName(body.name) : null;
    const pattern = Object.hasOwn(body, "pattern") ? validatePattern(row.kind, body.pattern) : null;
    const label = Object.hasOwn(body, "label") ? validateLabel(body.label) : null;
    const enabled = Object.hasOwn(body, "enabled") ? (validateEnabled(body.enabled) ? 1 : 0) : null;
    if (enabled === 1 && row.retired === 1) throw badRequest("a retired pack rule cannot be switched on");

    update.run(name, pattern, label, enabled, id);
    if (writeStage !== null && writeStage !== row.stage && hasStageColumn(db)) {
      db.prepare("UPDATE rules SET stage = ? WHERE id = ?").run(writeStage, id);
    }
    return toRule(get(id));
  });

  app.delete<{ Params: { id: string } }>("/api/rules/:id", async (req, reply) => {
    const id = parseId(req.params.id);
    const row = get(id);
    if (row.kind === "builtin") throw badRequest("built-in rules can only be disabled");
    remove.run(id);
    return reply.code(204).send();
  });
}
