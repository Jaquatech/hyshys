import type { FastifyInstance } from "fastify";
import { readFileSync } from "node:fs";
import type { DatabaseSync, SQLInputValue, StatementResultingChanges } from "node:sqlite";
import { ApiError, badRequest, objectBody } from "../http.js";
import { hasStageColumn } from "../pack-columns.js";
import { validateClientName } from "./client-keys.js";
import {
  NEW_UPSTREAM_DEFAULTS,
  readUpstreamFields,
  validateModelPattern,
  validUpstreamId,
} from "./model-routing.js";
import { NEW_ROUTE_DEFAULTS, readRouteFields, validRouteId } from "./relay-routes.js";
import { validateEnabled, validateLabel, validateName, validatePattern, validateStage } from "./rules.js";
import {
  validateAllowlistEntries,
  validateLabelMode,
  validateRuleSetMode,
  validateSensitivity,
  validateSetName,
} from "./rule-sets.js";
import { ALLOWLIST, normalizeAllowlist, REQUIRE_KEY } from "./settings.js";
import { readFields as readCaseFields } from "./testlab.js";

// Configuration export and import (cfg01, docs/CONFIG-TRANSFER.md). The file holds the customized configuration and
// nothing secret: no client keys or hashes, users, sessions, events or debug data. Import replaces every section that
// is present in the file and leaves absent sections alone; it runs in one transaction. The preview runs the very same
// code and rolls back, so what it reports is what apply does.
const FORMAT = "hyshys-config";
const VERSION = 1;
const MAX_BODY = 5 * 1024 * 1024;
const DEFAULT_SET = "default";
const SECTIONS = [
  "rules",
  "rule_sets",
  "client_rule_sets",
  "upstreams",
  "model_routes",
  "relay_routes",
  "settings",
  "testlab_cases",
] as const;
type Section = (typeof SECTIONS)[number];
const TOP_KEYS = new Set<string>(["format", "version", "exported_at", "app_version", ...SECTIONS]);
// Field names that must never be read from a file, wherever they sit in an item.
const SECRET_KEYS = new Set([
  "key_hash",
  "key_prefix",
  "password_hash",
  "password",
  "token",
  "authorization",
  "api_key",
  "api_key_enc",
]);

interface RuleRow {
  id: number;
  name: string;
  kind: string;
  pattern: string;
  label: string;
  enabled: number;
  spec_id: string | null;
  stage: string;
  retired: number;
}

interface Counts {
  added: number;
  changed: number;
  removed: number;
  unchanged: number;
  skipped: number;
}

interface Change {
  section: Section;
  kind: "added" | "changed" | "removed";
  item: string;
  detail?: string;
}

export interface ImportResult {
  summary: Partial<Record<Section, Counts>>;
  changes: Change[];
  warnings: string[];
}

interface ParsedRule {
  kind: "builtin" | "regex" | "keyword";
  key: string; // spec id or built-in name, or the user rule's name
  pattern: string;
  label: string;
  enabled: boolean;
  stage: "pre" | "post";
}

interface ParsedSet {
  name: string;
  all_rules: boolean;
  rules: string[];
  sensitivity?: "strict" | "balanced" | "quiet";
  label_mode?: "" | "category" | "specific";
  mode?: "enforce" | "shadow";
  allowlist?: string[];
}

interface ParsedRoute {
  id: string;
  fields: ReturnType<typeof readRouteFields>;
  rule_set: string | null;
}

interface ParsedUpstream {
  id: string;
  fields: ReturnType<typeof readUpstreamFields>;
}

interface ParsedModelRoute {
  pattern: string;
  upstream_id: string;
  rule_set: string | null;
  enabled: boolean;
}

interface ParsedCase {
  name: string;
  route_id: string;
  message: unknown;
  fields: unknown[];
  id_field: string;
  per_minute: number;
  total: number;
  seed: number;
}

interface Parsed {
  rules?: ParsedRule[];
  rule_sets?: ParsedSet[];
  client_rule_sets?: { client: string; rule_set: string }[];
  upstreams?: ParsedUpstream[];
  model_routes?: ParsedModelRoute[];
  relay_routes?: ParsedRoute[];
  settings?: { require_api_key?: boolean; allowlist?: string[] };
  testlab_cases?: ParsedCase[];
  warnings: string[];
}

const hasColumn = (db: DatabaseSync, table: string, column: string): boolean =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as unknown as { name: string }[]).some((c) => c.name === column);

const hasTable = (db: DatabaseSync, table: string): boolean =>
  db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined;

const ruleKey = (r: RuleRow): string => (r.kind === "builtin" ? r.spec_id || r.name : r.name);

function readRules(db: DatabaseSync): RuleRow[] {
  const spec = hasColumn(db, "rules", "spec_id") ? "spec_id" : "NULL AS spec_id";
  const retired = hasColumn(db, "rules", "retired") ? "retired" : "0 AS retired";
  const stage = hasStageColumn(db) ? "stage" : "'pre' AS stage";
  return db
    .prepare(`SELECT id, name, kind, pattern, label, enabled, ${spec}, ${retired}, ${stage} FROM rules ORDER BY id`)
    .all() as unknown as RuleRow[];
}

function appVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version?: string };
    return pkg.version ?? "unknown";
  } catch {
    return "unknown";
  }
}

// ---- export ----

export function exportConfig(db: DatabaseSync, now: Date): Record<string, unknown> {
  const rows = readRules(db).filter((r) => r.retired === 0);
  const keyOf = new Map(rows.map((r) => [r.id, ruleKey(r)]));

  const rules = rows.map((r) =>
    r.kind === "builtin"
      ? { key: ruleKey(r), kind: r.kind, enabled: r.enabled !== 0 }
      : { kind: r.kind, name: r.name, pattern: r.pattern, label: r.label, enabled: r.enabled !== 0, stage: r.stage === "post" ? "post" : "pre" },
  );

  const members = new Map<number, string[]>();
  for (const m of db.prepare("SELECT rule_set_id, rule_id FROM rule_set_rules").all() as unknown as { rule_set_id: number; rule_id: number }[]) {
    const key = keyOf.get(m.rule_id);
    if (key !== undefined) members.set(m.rule_set_id, [...(members.get(m.rule_set_id) ?? []), key]);
  }
  const withSetSens = hasColumn(db, "rule_sets", "sensitivity");
  const withSetLabel = hasColumn(db, "rule_sets", "label_mode");
  const withSetMode = hasColumn(db, "rule_sets", "mode");
  const withSetAllow = hasTable(db, "rule_set_allowlist");
  const allowBySet = new Map<number, string[]>();
  if (withSetAllow) {
    for (const a of db
      .prepare("SELECT rule_set_id, entry FROM rule_set_allowlist ORDER BY rule_set_id, entry")
      .all() as unknown as { rule_set_id: number; entry: string }[]) {
      allowBySet.set(a.rule_set_id, [...(allowBySet.get(a.rule_set_id) ?? []), a.entry]);
    }
  }
  const setCols = `id, name, all_rules, ${withSetSens ? "sensitivity" : "'balanced' AS sensitivity"}, ${withSetLabel ? "label_mode" : "'' AS label_mode"}, ${withSetMode ? "mode" : "'enforce' AS mode"}`;
  const setRows = db
    .prepare(`SELECT ${setCols} FROM rule_sets`)
    .all() as unknown as { id: number; name: string; all_rules: number; sensitivity: string; label_mode: string; mode: string }[];
  const ruleSets = setRows
    .map((s) => {
      const al = allowBySet.get(s.id) ?? [];
      return {
        name: s.name,
        all_rules: s.all_rules !== 0,
        rules: (members.get(s.id) ?? []).sort(),
        ...(s.sensitivity && s.sensitivity !== "balanced" ? { sensitivity: s.sensitivity } : {}),
        ...(s.label_mode ? { label_mode: s.label_mode } : {}),
        ...(s.mode === "shadow" ? { mode: "shadow" } : {}),
        ...(al.length > 0 ? { allowlist: al } : {}),
      };
    })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const clientSets = (
    db
      .prepare("SELECT c.client AS client, s.name AS rule_set FROM client_rule_sets c JOIN rule_sets s ON s.id = c.rule_set_id ORDER BY c.client")
      .all() as unknown as { client: string; rule_set: string }[]
  ).map((c) => ({ client: c.client, rule_set: c.rule_set }));

  const withClientSet = hasColumn(db, "relay_routes", "use_client_set");
  const routes = (
    db
      .prepare("SELECT r.*, s.name AS rule_set_name FROM relay_routes r LEFT JOIN rule_sets s ON s.id = r.rule_set_id ORDER BY r.id")
      .all() as unknown as Record<string, SQLInputValue>[]
  ).map((r) => ({
    id: r.id,
    name: r.name,
    target_url: r.target_url,
    methods: String(r.methods).split(",").filter((m) => m !== ""),
    rule_set: (r.rule_set_name as string | null) ?? null,
    require_key: r.require_key !== 0,
    ...(withClientSet ? { use_client_set: r.use_client_set !== 0 } : {}),
    dry_run: r.dry_run !== 0,
    enabled: r.enabled !== 0,
    max_body_kb: r.max_body_kb,
    timeout_s: r.timeout_s,
  }));

  const setting = (key: string): string | undefined =>
    (db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value;
  const allowlist = parseAllowlist(setting(ALLOWLIST));

  const cases = (
    db.prepare("SELECT * FROM testlab_cases ORDER BY name COLLATE NOCASE, id").all() as unknown as Record<string, unknown>[]
  ).map((c) => ({
    name: c.name,
    route_id: c.route_id,
    message: JSON.parse(String(c.message)) as unknown,
    fields: JSON.parse(String(c.fields)) as unknown,
    id_field: c.id_field,
    per_minute: c.per_minute,
    total: c.total,
    seed: c.seed,
  }));

  const upstreams = hasTable(db, "upstreams")
    ? (
        db
          .prepare("SELECT id, name, base_url, max_concurrent, max_queue, queue_timeout_s, enabled FROM upstreams ORDER BY id")
          .all() as unknown as Record<string, SQLInputValue>[]
      ).map((u) => ({
        id: u.id,
        name: u.name,
        base_url: u.base_url,
        max_concurrent: u.max_concurrent,
        max_queue: u.max_queue,
        queue_timeout_s: u.queue_timeout_s,
        enabled: u.enabled !== 0,
      }))
    : [];

  const modelRoutes = hasTable(db, "model_routes")
    ? (
        db
          .prepare(
            "SELECT r.pattern, r.upstream_id, s.name AS rule_set_name, r.enabled FROM model_routes r LEFT JOIN rule_sets s ON s.id = r.rule_set_id ORDER BY r.pattern",
          )
          .all() as unknown as Record<string, SQLInputValue>[]
      ).map((r) => ({
        pattern: r.pattern,
        upstream_id: r.upstream_id,
        rule_set: (r.rule_set_name as string | null) ?? null,
        enabled: r.enabled !== 0,
      }))
    : [];

  return {
    format: FORMAT,
    version: VERSION,
    exported_at: now.toISOString(),
    app_version: appVersion(),
    rules,
    rule_sets: ruleSets,
    client_rule_sets: clientSets,
    upstreams,
    model_routes: modelRoutes,
    relay_routes: routes,
    settings: { require_api_key: setting(REQUIRE_KEY) === "1", allowlist },
    testlab_cases: cases,
  };
}

function parseAllowlist(value: string | undefined): string[] {
  if (value === undefined) return [];
  try {
    const v: unknown = JSON.parse(value);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

// ---- parse and validate (no writes) ----

// Runs a validator and prefixes its 400 message with where in the file the problem is.
function at<T>(where: string, fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof ApiError) throw badRequest(`${where}: ${err.message}`);
    throw err;
  }
}

function list(file: Record<string, unknown>, name: Section): unknown[] | undefined {
  if (!Object.hasOwn(file, name)) return undefined;
  const v = file[name];
  if (!Array.isArray(v)) throw badRequest(`${name} must be a list`);
  return v;
}

function item(v: unknown, where: string, warnings: string[]): Record<string, unknown> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw badRequest(`${where} must be an object`);
  for (const k of Object.keys(v)) {
    if (SECRET_KEYS.has(k)) warnings.push(`${where}: ignored the field ${k} (secrets are never imported)`);
  }
  return v as Record<string, unknown>;
}

function noDuplicates(names: string[], what: string, nocase = false): void {
  const seen = new Set<string>();
  for (const n of names) {
    const k = nocase ? n.toLowerCase() : n;
    if (seen.has(k)) throw badRequest(`${what} "${n}" appears twice`);
    seen.add(k);
  }
}

export function parseConfig(db: DatabaseSync, body: unknown): Parsed {
  const file = objectBody(body);
  const unsupported = badRequest("unsupported file");
  if (file.format !== FORMAT) throw unsupported;
  if (typeof file.version !== "number" || !Number.isInteger(file.version) || file.version < 1 || file.version > VERSION) {
    throw unsupported;
  }
  const warnings: string[] = [];
  for (const k of Object.keys(file)) {
    if (TOP_KEYS.has(k)) continue;
    warnings.push(
      SECRET_KEYS.has(k) ? `ignored the field ${k} (secrets are never imported)` : `ignored the unknown top-level key ${k}`,
    );
  }
  const out: Parsed = { warnings };

  const rules = list(file, "rules");
  if (rules) {
    out.rules = rules.map((raw, i) => {
      const where = `rules[${i}]`;
      const o = item(raw, where, warnings);
      return at(where, (): ParsedRule => {
        if (o.kind === "builtin") {
          if (typeof o.key !== "string" || o.key === "" || o.key.length > 200) throw badRequest("key must be the rule's spec id or name");
          return { kind: "builtin", key: o.key, pattern: "", label: "", enabled: validateEnabled(o.enabled), stage: "pre" };
        }
        if (o.kind !== "regex" && o.kind !== "keyword") throw badRequest("kind must be builtin, regex or keyword");
        const stage = o.stage === undefined ? "pre" : validateStage(o.stage);
        if (stage === "post" && !hasStageColumn(db)) {
          throw badRequest("the database has no stage column yet: start the proxy once so it can migrate, then retry");
        }
        return {
          kind: o.kind,
          key: validateName(o.name),
          pattern: validatePattern(o.kind, o.pattern),
          label: validateLabel(o.label),
          enabled: o.enabled === undefined ? true : validateEnabled(o.enabled),
          stage,
        };
      });
    });
    noDuplicates(out.rules.filter((r) => r.kind === "builtin").map((r) => r.key), "built-in rule key");
    noDuplicates(out.rules.filter((r) => r.kind !== "builtin").map((r) => r.key), "rule name");
  }

  const sets = list(file, "rule_sets");
  if (sets) {
    out.rule_sets = sets.map((raw, i) => {
      const where = `rule_sets[${i}]`;
      const o = item(raw, where, warnings);
      return at(where, (): ParsedSet => {
        const name = o.name === DEFAULT_SET ? DEFAULT_SET : validateSetName(o.name);
        if (o.all_rules !== undefined && typeof o.all_rules !== "boolean") throw badRequest("all_rules must be true or false");
        if (!Array.isArray(o.rules) || o.rules.some((k) => typeof k !== "string")) throw badRequest("rules must be a list of rule keys");
        const outSet: ParsedSet = { name, all_rules: o.all_rules === true, rules: [...new Set(o.rules as string[])] };
        if (Object.hasOwn(o, "sensitivity")) outSet.sensitivity = validateSensitivity(o.sensitivity);
        if (Object.hasOwn(o, "label_mode")) outSet.label_mode = validateLabelMode(o.label_mode);
        if (Object.hasOwn(o, "mode")) outSet.mode = validateRuleSetMode(o.mode);
        if (Object.hasOwn(o, "allowlist")) outSet.allowlist = validateAllowlistEntries(o.allowlist);
        return outSet;
      });
    });
    noDuplicates(out.rule_sets.map((s) => s.name), "rule set", true);
  }

  const clients = list(file, "client_rule_sets");
  if (clients) {
    out.client_rule_sets = clients.map((raw, i) => {
      const where = `client_rule_sets[${i}]`;
      const o = item(raw, where, warnings);
      return at(where, () => {
        if (typeof o.rule_set !== "string" || o.rule_set === "") throw badRequest("rule_set must be a rule set name");
        return { client: validateClientName(o.client), rule_set: o.rule_set };
      });
    });
    noDuplicates(out.client_rule_sets.map((c) => c.client), "client");
  }

  const upstreams = list(file, "upstreams");
  if (upstreams) {
    out.upstreams = upstreams.map((raw, i) => {
      const where = `upstreams[${i}]`;
      const o = item(raw, where, warnings);
      return at(where, (): ParsedUpstream => {
        if (!validUpstreamId(o.id)) {
          throw badRequest("id must be 1 to 40 characters: a-z, 0-9 or -, starting with a letter or digit");
        }
        if (!Object.hasOwn(o, "name")) throw badRequest("name must be 1 to 80 characters");
        if (!Object.hasOwn(o, "base_url")) throw badRequest("base_url is required");
        const { api_key: _k, api_key_enc: _e, has_key: _h, ...rest } = o;
        let fields: ReturnType<typeof readUpstreamFields>;
        try {
          fields = readUpstreamFields(rest, NEW_UPSTREAM_DEFAULTS);
        } catch (err) {
          if (err instanceof ApiError && err.message.startsWith("target_url")) {
            throw badRequest(err.message.replace(/^target_url/, "base_url"));
          }
          throw err;
        }
        return { id: o.id, fields };
      });
    });
    noDuplicates(out.upstreams.map((u) => u.id), "upstream id");
  }

  const modelRoutes = list(file, "model_routes");
  if (modelRoutes) {
    out.model_routes = modelRoutes.map((raw, i) => {
      const where = `model_routes[${i}]`;
      const o = item(raw, where, warnings);
      return at(where, (): ParsedModelRoute => {
        const pattern = validateModelPattern(o.pattern);
        if (!validUpstreamId(o.upstream_id)) throw badRequest("upstream_id must be a valid upstream id");
        const ruleSet = o.rule_set;
        if (ruleSet !== undefined && ruleSet !== null && typeof ruleSet !== "string") {
          throw badRequest("rule_set must be a rule set name or null");
        }
        const enabled = o.enabled === undefined ? true : validateEnabled(o.enabled);
        return {
          pattern,
          upstream_id: o.upstream_id,
          rule_set: (ruleSet as string | null | undefined) ?? null,
          enabled,
        };
      });
    });
    noDuplicates(out.model_routes.map((r) => r.pattern), "model pattern");
  }

  const routes = list(file, "relay_routes");
  if (routes) {
    out.relay_routes = routes.map((raw, i) => {
      const where = `relay_routes[${i}]`;
      const o = item(raw, where, warnings);
      return at(where, (): ParsedRoute => {
        if (!validRouteId(o.id)) throw badRequest("id must be 1 to 40 characters: a-z, 0-9 or -, starting with a letter or digit");
        if (!Object.hasOwn(o, "name")) throw badRequest("name must be 1 to 80 characters");
        if (!Object.hasOwn(o, "target_url")) throw badRequest("target_url is required");
        const ruleSet = o.rule_set;
        if (ruleSet !== undefined && ruleSet !== null && typeof ruleSet !== "string") throw badRequest("rule_set must be a rule set name or null");
        // The set is given by name; ids differ between installations.
        const { rule_set: _name, rule_set_id: _id, ...rest } = o;
        return { id: o.id, fields: readRouteFields(rest, NEW_ROUTE_DEFAULTS), rule_set: (ruleSet as string | null | undefined) ?? null };
      });
    });
    noDuplicates(out.relay_routes.map((r) => r.id), "route id");
  }

  if (Object.hasOwn(file, "settings")) {
    const s = file.settings;
    if (typeof s !== "object" || s === null || Array.isArray(s)) throw badRequest("settings must be an object");
    const o = item(s, "settings", warnings);
    out.settings = {};
    for (const k of Object.keys(o)) {
      if (k !== REQUIRE_KEY && k !== ALLOWLIST && !SECRET_KEYS.has(k)) warnings.push(`settings: ignored the unknown key ${k}`);
    }
    if (Object.hasOwn(o, REQUIRE_KEY)) {
      if (typeof o[REQUIRE_KEY] !== "boolean") throw badRequest("settings.require_api_key must be true or false");
      out.settings.require_api_key = o[REQUIRE_KEY];
    }
    if (Object.hasOwn(o, ALLOWLIST)) out.settings.allowlist = at("settings.allowlist", () => normalizeAllowlist(o[ALLOWLIST]));
  }

  const cases = list(file, "testlab_cases");
  if (cases) {
    out.testlab_cases = cases.map((raw, i) => {
      const where = `testlab_cases[${i}]`;
      const o = item(raw, where, warnings);
      const f = at(where, () => readCaseFields(o, null));
      return f as ParsedCase;
    });
    noDuplicates(out.testlab_cases.map((c) => c.name), "test case", true);
  }
  return out;
}

// ---- apply (inside a transaction) ----

const onOff = (b: boolean): string => (b ? "on" : "off");
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

class Report {
  readonly summary: Partial<Record<Section, Counts>> = {};
  readonly changes: Change[] = [];
  constructor(readonly warnings: string[]) {}

  count(section: Section, kind: keyof Counts, n = 1): void {
    const c = (this.summary[section] ??= { added: 0, changed: 0, removed: 0, unchanged: 0, skipped: 0 });
    c[kind] += n;
  }

  add(section: Section, kind: Change["kind"], item: string, detail?: string): void {
    this.count(section, kind);
    this.changes.push({ section, kind, item, ...(detail === undefined ? {} : { detail }) });
  }

  open(section: Section): void {
    this.count(section, "added", 0);
  }
}

// Lines "Label: a -> b" for each pair that differs.
function diffLines(pairs: [string, unknown, unknown][]): string[] {
  return pairs
    .filter(([, a, b]) => !same(a, b))
    .map(([label, a, b]) => `${label}: ${Array.isArray(a) ? a.join(",") : String(a)} -> ${Array.isArray(b) ? b.join(",") : String(b)}`);
}

function applyConfig(db: DatabaseSync, p: Parsed): ImportResult {
  const rep = new Report(p.warnings);
  const run = (sql: string, ...v: SQLInputValue[]) => db.prepare(sql).run(...v);

  if (p.rules) applyRules(db, p.rules, rep, run);
  if (p.rule_sets) applyRuleSets(db, p.rule_sets, rep, run);
  if (p.client_rule_sets) applyClients(db, p.client_rule_sets, rep, run);
  if (p.upstreams) applyUpstreams(db, p.upstreams, p.model_routes !== undefined, rep, run);
  if (p.model_routes) applyModelRoutes(db, p.model_routes, rep, run);
  if (p.relay_routes) applyRoutes(db, p.relay_routes, rep, run);
  if (p.settings) applySettings(db, p.settings, rep, run);
  if (p.testlab_cases) applyCases(db, p.testlab_cases, rep, run);
  return { summary: rep.summary, changes: rep.changes, warnings: rep.warnings };
}

type Run = (sql: string, ...v: SQLInputValue[]) => StatementResultingChanges;

function applyRules(db: DatabaseSync, parsed: ParsedRule[], rep: Report, run: Run): void {
  rep.open("rules");
  const hasStage = hasStageColumn(db);
  const rows = readRules(db);
  const builtins = new Map(rows.filter((r) => r.kind === "builtin").map((r) => [ruleKey(r), r]));
  const users = new Map<string, RuleRow>();
  for (const r of rows) if (r.kind !== "builtin" && !users.has(r.name)) users.set(r.name, r);
  const kept = new Set<number>();

  for (const f of parsed) {
    if (f.kind === "builtin") {
      const row = builtins.get(f.key);
      if (!row) {
        rep.warnings.push(`rules: no built-in or pack rule "${f.key}" here, skipped`);
        rep.count("rules", "skipped");
      } else if (row.retired !== 0 && f.enabled) {
        rep.warnings.push(`rules: "${f.key}" is retired here and cannot be switched on, skipped`);
        rep.count("rules", "skipped");
      } else if ((row.enabled !== 0) === f.enabled) {
        rep.count("rules", "unchanged");
      } else {
        run("UPDATE rules SET enabled = ? WHERE id = ?", f.enabled ? 1 : 0, row.id);
        rep.add("rules", "changed", f.key, `Enabled: ${onOff(row.enabled !== 0)} -> ${onOff(f.enabled)}`);
      }
      continue;
    }
    const row = users.get(f.key);
    if (!row) {
      if (hasStage) {
        run("INSERT INTO rules (name, kind, pattern, label, enabled, stage) VALUES (?, ?, ?, ?, ?, ?)", f.key, f.kind, f.pattern, f.label, f.enabled ? 1 : 0, f.stage);
      } else {
        run("INSERT INTO rules (name, kind, pattern, label, enabled) VALUES (?, ?, ?, ?, ?)", f.key, f.kind, f.pattern, f.label, f.enabled ? 1 : 0);
      }
      rep.add("rules", "added", f.key);
      continue;
    }
    kept.add(row.id);
    const lines = diffLines([
      ["Kind", row.kind, f.kind],
      ["Pattern", row.pattern, f.pattern],
      ["Label", row.label, f.label],
      ["Enabled", onOff(row.enabled !== 0), onOff(f.enabled)],
      ["Stage", row.stage, f.stage],
    ]).map((l) => (l.startsWith("Pattern:") ? "Pattern changed" : l));
    if (lines.length === 0) {
      rep.count("rules", "unchanged");
      continue;
    }
    run("UPDATE rules SET kind = ?, pattern = ?, label = ?, enabled = ? WHERE id = ?", f.kind, f.pattern, f.label, f.enabled ? 1 : 0, row.id);
    if (hasStage) run("UPDATE rules SET stage = ? WHERE id = ?", f.stage, row.id);
    rep.add("rules", "changed", f.key, lines.join("; "));
  }

  // User rules missing from the file are removed (rule set memberships go with them).
  for (const r of rows) {
    if (r.kind === "builtin" || kept.has(r.id)) continue;
    run("DELETE FROM rule_set_rules WHERE rule_id = ?", r.id);
    run("DELETE FROM rules WHERE id = ?", r.id);
    rep.add("rules", "removed", r.name);
  }
}

function applyRuleSets(db: DatabaseSync, parsed: ParsedSet[], rep: Report, run: Run): void {
  rep.open("rule_sets");
  // Rule key to id, as the rules are now (built-in key first, then the user rule's name).
  const ids = new Map<string, number>();
  for (const r of readRules(db)) {
    if (r.retired === 0 && (r.kind === "builtin" || !ids.has(ruleKey(r)))) ids.set(ruleKey(r), r.id);
  }
  const sets = new Map(
    (db.prepare("SELECT id, name, all_rules FROM rule_sets").all() as unknown as { id: number; name: string; all_rules: number }[]).map((s) => [s.name, s]),
  );
  const memberStmt = db.prepare("SELECT rule_id FROM rule_set_rules WHERE rule_set_id = ?");
  const inFile = new Set(parsed.map((s) => s.name));

  const withSetSens = hasColumn(db, "rule_sets", "sensitivity");
  const withSetLabel = hasColumn(db, "rule_sets", "label_mode");
  const withSetMode = hasColumn(db, "rule_sets", "mode");
  const withSetAllow = hasTable(db, "rule_set_allowlist");
  const setAllow = (id: number, list: string[] | undefined) => {
    if (!withSetAllow || list === undefined) return;
    run("DELETE FROM rule_set_allowlist WHERE rule_set_id = ?", id);
    for (const e of list) run("INSERT INTO rule_set_allowlist (rule_set_id, entry) VALUES (?, ?)", id, e);
  };
  for (const f of parsed) {
    const wanted = new Set<number>();
    for (const key of f.rules) {
      const id = ids.get(key);
      if (id === undefined) {
        rep.warnings.push(`rule_sets: "${f.name}" refers to the rule "${key}", which does not exist here, skipped`);
      } else {
        wanted.add(id);
      }
    }
    const allRules = f.name === DEFAULT_SET ? true : f.all_rules;
    const row = sets.get(f.name);
    let setId: number;
    const lines: string[] = [];
    if (!row) {
      setId = Number(run("INSERT INTO rule_sets (name, all_rules) VALUES (?, ?)", f.name, allRules ? 1 : 0).lastInsertRowid);
      if (withSetSens && f.sensitivity !== undefined) run("UPDATE rule_sets SET sensitivity = ? WHERE id = ?", f.sensitivity, setId);
      if (withSetLabel && f.label_mode !== undefined) run("UPDATE rule_sets SET label_mode = ? WHERE id = ?", f.label_mode, setId);
      if (withSetMode && f.mode !== undefined) run("UPDATE rule_sets SET mode = ? WHERE id = ?", f.mode, setId);
      setAllow(setId, f.allowlist);
      for (const id of wanted) run("INSERT INTO rule_set_rules (rule_set_id, rule_id) VALUES (?, ?)", setId, id);
      rep.add("rule_sets", "added", f.name, `${wanted.size} rules`);
      continue;
    }
    setId = row.id;
    const have = new Set((memberStmt.all(setId) as unknown as { rule_id: number }[]).map((m) => m.rule_id));
    const plus = [...wanted].filter((id) => !have.has(id)).length;
    const minus = [...have].filter((id) => !wanted.has(id)).length;
    if (plus + minus > 0) lines.push(`Rules: +${plus} -${minus}`);
    if ((row.all_rules !== 0) !== allRules) lines.push(`All rules: ${onOff(row.all_rules !== 0)} -> ${onOff(allRules)}`);
    if (withSetSens && f.sensitivity !== undefined) {
      const curSens = (db.prepare("SELECT sensitivity FROM rule_sets WHERE id = ?").get(setId) as { sensitivity: string }).sensitivity;
      if (curSens !== f.sensitivity) lines.push(`Sensitivity: ${curSens} -> ${f.sensitivity}`);
    }
    if (withSetLabel && f.label_mode !== undefined) {
      const curLabel = (db.prepare("SELECT label_mode FROM rule_sets WHERE id = ?").get(setId) as { label_mode: string }).label_mode;
      if (curLabel !== f.label_mode) lines.push(`Label mode: ${curLabel} -> ${f.label_mode}`);
    }
    if (withSetMode && f.mode !== undefined) {
      const curMode = (db.prepare("SELECT mode FROM rule_sets WHERE id = ?").get(setId) as { mode: string }).mode;
      if (curMode !== f.mode) lines.push(`Mode: ${curMode} -> ${f.mode}`);
    }
    if (withSetAllow && f.allowlist !== undefined) {
      const curAllow = (db.prepare("SELECT entry FROM rule_set_allowlist WHERE rule_set_id = ? ORDER BY entry").all(setId) as { entry: string }[]).map((x) => x.entry);
      if (!same(curAllow, [...f.allowlist].sort())) lines.push(`Allowlist: ${curAllow.length} -> ${f.allowlist.length} entries`);
    }
    if (lines.length === 0) {
      rep.count("rule_sets", "unchanged");
      continue;
    }
    run("UPDATE rule_sets SET all_rules = ? WHERE id = ?", allRules ? 1 : 0, setId);
    if (withSetSens && f.sensitivity !== undefined) run("UPDATE rule_sets SET sensitivity = ? WHERE id = ?", f.sensitivity, setId);
    if (withSetLabel && f.label_mode !== undefined) run("UPDATE rule_sets SET label_mode = ? WHERE id = ?", f.label_mode, setId);
    if (withSetMode && f.mode !== undefined) run("UPDATE rule_sets SET mode = ? WHERE id = ?", f.mode, setId);
    setAllow(setId, f.allowlist);
    run("DELETE FROM rule_set_rules WHERE rule_set_id = ?", setId);
    for (const id of wanted) run("INSERT INTO rule_set_rules (rule_set_id, rule_id) VALUES (?, ?)", setId, id);
    rep.add("rule_sets", "changed", f.name, lines.join("; "));
  }

  // Sets missing from the file go, except default. Their clients go with them; routes fall back to default.
  for (const [name, row] of sets) {
    if (inFile.has(name) || name === DEFAULT_SET) continue;
    run("DELETE FROM client_rule_sets WHERE rule_set_id = ?", row.id);
    run("DELETE FROM rule_set_rules WHERE rule_set_id = ?", row.id);
    run("UPDATE relay_routes SET rule_set_id = NULL WHERE rule_set_id = ?", row.id);
    if (hasTable(db, "model_routes")) {
      run("UPDATE model_routes SET rule_set_id = NULL WHERE rule_set_id = ?", row.id);
    }
    run("DELETE FROM rule_sets WHERE id = ?", row.id);
    rep.add("rule_sets", "removed", name);
  }
}

function setIds(db: DatabaseSync): Map<string, number> {
  return new Map((db.prepare("SELECT id, name FROM rule_sets").all() as unknown as { id: number; name: string }[]).map((s) => [s.name, s.id]));
}

function applyClients(db: DatabaseSync, parsed: { client: string; rule_set: string }[], rep: Report, run: Run): void {
  rep.open("client_rule_sets");
  const sets = setIds(db);
  const current = new Map(
    (db.prepare("SELECT client, rule_set_id FROM client_rule_sets").all() as unknown as { client: string; rule_set_id: number }[]).map((c) => [c.client, c.rule_set_id]),
  );
  const names = new Map([...sets].map(([n, id]) => [id, n]));
  const inFile = new Set(parsed.map((f) => f.client)); // a skipped client keeps its current assignment
  for (const f of parsed) {
    const id = sets.get(f.rule_set);
    if (id === undefined) {
      rep.warnings.push(`client_rule_sets: "${f.client}" is assigned to the rule set "${f.rule_set}", which does not exist here, skipped`);
      rep.count("client_rule_sets", "skipped");
      continue;
    }
    const had = current.get(f.client);
    if (had === id) {
      rep.count("client_rule_sets", "unchanged");
      continue;
    }
    run("INSERT INTO client_rule_sets (client, rule_set_id) VALUES (?, ?) ON CONFLICT(client) DO UPDATE SET rule_set_id = excluded.rule_set_id", f.client, id);
    if (had === undefined) rep.add("client_rule_sets", "added", f.client, `Rule set: ${f.rule_set}`);
    else rep.add("client_rule_sets", "changed", f.client, `Rule set: ${names.get(had) ?? had} -> ${f.rule_set}`);
  }
  for (const client of current.keys()) {
    if (inFile.has(client)) continue;
    run("DELETE FROM client_rule_sets WHERE client = ?", client);
    rep.add("client_rule_sets", "removed", client);
  }
}

function applyUpstreams(db: DatabaseSync, parsed: ParsedUpstream[], modelRoutesInFile: boolean, rep: Report, run: Run): void {
  rep.open("upstreams");
  const current = new Map(
    (db.prepare("SELECT * FROM upstreams").all() as unknown as Record<string, SQLInputValue>[]).map((u) => [String(u.id), u]),
  );
  const keep = new Set<string>();
  for (const f of parsed) {
    keep.add(f.id);
    const x = f.fields;
    const row = current.get(f.id);
    if (!row) {
      run(
        `INSERT INTO upstreams (id, name, base_url, api_key_enc, max_concurrent, max_queue, queue_timeout_s, enabled)
         VALUES (?, ?, ?, '', ?, ?, ?, ?)`,
        f.id,
        x.name,
        x.base_url,
        x.max_concurrent,
        x.max_queue,
        x.queue_timeout_s,
        x.enabled ? 1 : 0,
      );
      rep.add("upstreams", "added", f.id, x.base_url);
      continue;
    }
    const flag = (v: unknown) => onOff(v !== 0);
    const lines = diffLines([
      ["Name", row.name, x.name],
      ["Base URL", row.base_url, x.base_url],
      ["Max concurrent", row.max_concurrent, x.max_concurrent],
      ["Max queue", row.max_queue, x.max_queue],
      ["Queue timeout (s)", row.queue_timeout_s, x.queue_timeout_s],
      ["Enabled", flag(row.enabled), onOff(x.enabled)],
    ]);
    if (lines.length === 0) {
      rep.count("upstreams", "unchanged");
      continue;
    }
    // Preserve api_key_enc when updating non-key fields.
    run(
      `UPDATE upstreams SET name = ?, base_url = ?, max_concurrent = ?, max_queue = ?, queue_timeout_s = ?, enabled = ?,
         updated_at = datetime('now') WHERE id = ?`,
      x.name,
      x.base_url,
      x.max_concurrent,
      x.max_queue,
      x.queue_timeout_s,
      x.enabled ? 1 : 0,
      f.id,
    );
    rep.add("upstreams", "changed", f.id, lines.join("; "));
  }
  for (const id of current.keys()) {
    if (keep.has(id)) continue;
    const dependents = db
      .prepare("SELECT pattern FROM model_routes WHERE upstream_id = ?")
      .all(id) as unknown as { pattern: string }[];
    if (dependents.length > 0) {
      run("DELETE FROM model_routes WHERE upstream_id = ?", id);
      if (!modelRoutesInFile) {
        for (const d of dependents) rep.add("model_routes", "removed", d.pattern, `Upstream removed: ${id}`);
      }
    }
    run("DELETE FROM upstreams WHERE id = ?", id);
    rep.add("upstreams", "removed", id);
  }
}

function applyModelRoutes(db: DatabaseSync, parsed: ParsedModelRoute[], rep: Report, run: Run): void {
  rep.open("model_routes");
  const sets = setIds(db);
  const names = new Map([...sets].map(([n, id]) => [id, n]));
  const upstreamIds = new Set(
    (db.prepare("SELECT id FROM upstreams").all() as unknown as { id: string }[]).map((u) => u.id),
  );
  const current = new Map(
    (db.prepare("SELECT * FROM model_routes").all() as unknown as Record<string, SQLInputValue>[]).map((r) => [
      String(r.pattern),
      r,
    ]),
  );
  const keep = new Set<string>();
  for (const f of parsed) {
    if (!upstreamIds.has(f.upstream_id)) {
      throw badRequest(`model_routes: "${f.pattern}" refers to unknown upstream "${f.upstream_id}"`);
    }
    keep.add(f.pattern);
    let setId: number | null = null;
    if (f.rule_set !== null) {
      const id = sets.get(f.rule_set);
      if (id === undefined) {
        rep.warnings.push(
          `model_routes: "${f.pattern}" uses the rule set "${f.rule_set}", which does not exist here, set to caller's rule set`,
        );
      } else {
        setId = id;
      }
    }
    const row = current.get(f.pattern);
    if (!row) {
      run(
        "INSERT INTO model_routes (pattern, upstream_id, rule_set_id, enabled) VALUES (?, ?, ?, ?)",
        f.pattern,
        f.upstream_id,
        setId,
        f.enabled ? 1 : 0,
      );
      rep.add("model_routes", "added", f.pattern, f.upstream_id);
      continue;
    }
    const setName = (id: unknown) => (typeof id === "number" ? (names.get(id) ?? String(id)) : "caller's set");
    const lines = diffLines([
      ["Upstream", row.upstream_id, f.upstream_id],
      ["Rule set", setName(row.rule_set_id), setName(setId)],
      ["Enabled", onOff(row.enabled !== 0), onOff(f.enabled)],
    ]);
    if (lines.length === 0) {
      rep.count("model_routes", "unchanged");
      continue;
    }
    run(
      "UPDATE model_routes SET upstream_id = ?, rule_set_id = ?, enabled = ?, updated_at = datetime('now') WHERE id = ?",
      f.upstream_id,
      setId,
      f.enabled ? 1 : 0,
      row.id as number,
    );
    rep.add("model_routes", "changed", f.pattern, lines.join("; "));
  }
  for (const [pattern, row] of current) {
    if (keep.has(pattern)) continue;
    run("DELETE FROM model_routes WHERE id = ?", row.id as number);
    rep.add("model_routes", "removed", pattern);
  }
}

function applyRoutes(db: DatabaseSync, parsed: ParsedRoute[], rep: Report, run: Run): void {
  rep.open("relay_routes");
  const sets = setIds(db);
  const names = new Map([...sets].map(([n, id]) => [id, n]));
  const current = new Map(
    (db.prepare("SELECT * FROM relay_routes").all() as unknown as Record<string, SQLInputValue>[]).map((r) => [String(r.id), r]),
  );
  const keep = new Set<string>();
  for (const f of parsed) {
    keep.add(f.id);
    let setId: number | null = null;
    if (f.rule_set !== null) {
      const id = sets.get(f.rule_set);
      if (id === undefined) rep.warnings.push(`relay_routes: "${f.id}" uses the rule set "${f.rule_set}", which does not exist here, set to the default`);
      else setId = id;
    }
    const x = f.fields;
    const values: SQLInputValue[] = [x.name, x.target_url, x.methods.join(","), setId, x.require_key ? 1 : 0, x.dry_run ? 1 : 0, x.enabled ? 1 : 0, x.max_body_kb, x.timeout_s, x.use_client_set ? 1 : 0];
    const row = current.get(f.id);
    if (!row) {
      run(
        `INSERT INTO relay_routes (name, target_url, methods, rule_set_id, require_key, dry_run, enabled, max_body_kb, timeout_s, use_client_set, id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ...values,
        f.id,
      );
      rep.add("relay_routes", "added", f.id, x.target_url);
      continue;
    }
    const setName = (id: unknown) => (typeof id === "number" ? (names.get(id) ?? String(id)) : "default");
    const flag = (v: unknown) => onOff(v !== 0);
    const lines = diffLines([
      ["Name", row.name, x.name],
      ["Target URL", row.target_url, x.target_url],
      ["Methods", String(row.methods).split(","), x.methods],
      ["Rule set", setName(row.rule_set_id), setName(setId)],
      ["Require key", flag(row.require_key), onOff(x.require_key)],
      ["Dry run", flag(row.dry_run), onOff(x.dry_run)],
      ["Enabled", flag(row.enabled), onOff(x.enabled)],
      ["Max body (KB)", row.max_body_kb, x.max_body_kb],
      ["Timeout (s)", row.timeout_s, x.timeout_s],
      ["Follow caller's set", flag(row.use_client_set), onOff(x.use_client_set)],
    ]);
    if (lines.length === 0) {
      rep.count("relay_routes", "unchanged");
      continue;
    }
    run(
      `UPDATE relay_routes SET name = ?, target_url = ?, methods = ?, rule_set_id = ?, require_key = ?, dry_run = ?, enabled = ?,
         max_body_kb = ?, timeout_s = ?, use_client_set = ?, updated_at = datetime('now') WHERE id = ?`,
      ...values,
      f.id,
    );
    rep.add("relay_routes", "changed", f.id, lines.join("; "));
  }
  for (const id of current.keys()) {
    if (keep.has(id)) continue;
    run("DELETE FROM relay_routes WHERE id = ?", id);
    rep.add("relay_routes", "removed", id);
  }
}

function applySettings(db: DatabaseSync, s: NonNullable<Parsed["settings"]>, rep: Report, run: Run): void {
  rep.open("settings");
  const upsert = (key: string, value: string) =>
    run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')", key, value);
  const read = (key: string) => (db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value;
  if (s.require_api_key !== undefined) {
    const before = read(REQUIRE_KEY) === "1";
    if (before === s.require_api_key) rep.count("settings", "unchanged");
    else {
      upsert(REQUIRE_KEY, s.require_api_key ? "1" : "0");
      rep.add("settings", "changed", REQUIRE_KEY, `Require API key: ${onOff(before)} -> ${onOff(s.require_api_key)}`);
    }
  }
  if (s.allowlist !== undefined) {
    const before = parseAllowlist(read(ALLOWLIST));
    if (same(before, s.allowlist)) rep.count("settings", "unchanged");
    else {
      upsert(ALLOWLIST, JSON.stringify(s.allowlist));
      rep.add("settings", "changed", ALLOWLIST, `Allow list: ${before.length} -> ${s.allowlist.length} entries`);
    }
  }
}

function applyCases(db: DatabaseSync, parsed: ParsedCase[], rep: Report, run: Run): void {
  rep.open("testlab_cases");
  const current = new Map(
    (db.prepare("SELECT * FROM testlab_cases").all() as unknown as Record<string, unknown>[]).map((c) => [String(c.name).toLowerCase(), c]),
  );
  const keep = new Set<string>();
  for (const f of parsed) {
    const key = f.name.toLowerCase();
    keep.add(key);
    const values: SQLInputValue[] = [f.name, f.route_id, JSON.stringify(f.message), JSON.stringify(f.fields), f.id_field, f.per_minute, f.total, f.seed];
    const row = current.get(key);
    if (!row) {
      run("INSERT INTO testlab_cases (name, route_id, message, fields, id_field, per_minute, total, seed) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", ...values);
      rep.add("testlab_cases", "added", f.name);
      continue;
    }
    const lines = diffLines([
      ["Name", row.name, f.name],
      ["Route", row.route_id, f.route_id],
      ["Message", JSON.parse(String(row.message)), f.message],
      ["Fields", JSON.parse(String(row.fields)), f.fields],
      ["ID field", row.id_field, f.id_field],
      ["Per minute", row.per_minute, f.per_minute],
      ["Total", row.total, f.total],
      ["Seed", row.seed, f.seed],
    ]).map((l) => (l.startsWith("Message:") || l.startsWith("Fields:") ? l.split(":")[0] + " changed" : l));
    if (lines.length === 0) {
      rep.count("testlab_cases", "unchanged");
      continue;
    }
    run(
      `UPDATE testlab_cases SET name = ?, route_id = ?, message = ?, fields = ?, id_field = ?, per_minute = ?, total = ?, seed = ?,
         updated_at = datetime('now') WHERE id = ?`,
      ...values,
      row.id as number,
    );
    rep.add("testlab_cases", "changed", f.name, lines.join("; "));
  }
  for (const [key, row] of current) {
    if (keep.has(key)) continue;
    run("DELETE FROM testlab_cases WHERE id = ?", row.id as number);
    rep.add("testlab_cases", "removed", String(row.name));
  }
}

// One transaction. The preview rolls it back, so it reports exactly what apply does and writes nothing.
function inImport(db: DatabaseSync, parsed: Parsed, commit: boolean): ImportResult {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = applyConfig(db, parsed);
    db.exec(commit ? "COMMIT" : "ROLLBACK");
    return result;
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // already rolled back
    }
    throw err;
  }
}

export function registerConfigTransfer(app: FastifyInstance, db: DatabaseSync): void {
  // Admin only: the auth guard (auth/guard.ts) refuses every /api/config/ call from a viewer.
  app.get("/api/config/export", async (_req, reply) => {
    const now = new Date();
    reply
      .header("content-type", "application/json; charset=utf-8")
      .header("content-disposition", `attachment; filename="hyshys-config-${now.toISOString().slice(0, 10)}.json"`);
    return JSON.stringify(exportConfig(db, now), null, 2);
  });

  app.post("/api/config/import/preview", { bodyLimit: MAX_BODY }, async (req) => {
    const result = inImport(db, parseConfig(db, req.body), false);
    return { applied: false, ...result };
  });

  app.post("/api/config/import/apply", { bodyLimit: MAX_BODY }, async (req) => {
    const result = inImport(db, parseConfig(db, req.body), true);
    // Audit line: counts only, never values.
    const counts = Object.fromEntries(
      Object.entries(result.summary).map(([k, c]) => [k, `+${c.added} ~${c.changed} -${c.removed} =${c.unchanged} !${c.skipped}`]),
    );
    req.log.info({ counts, warnings: result.warnings.length }, "config import applied");
    return { applied: true, ...result };
  });
}
