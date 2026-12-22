import type { FastifyInstance } from "fastify";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import {
  badRequest,
  conflict,
  inTransaction,
  notFound,
  objectBody,
  pageOf,
  parseId,
  readPaging,
  readString,
  SqlWhere,
} from "../http.js";
import { createRelay, type RelayDeps } from "./relay.js";
import {
  validateAllowlistEntries,
  validateClients,
  validateLabelMode,
  validateRuleSetMode,
  validateSensitivity,
  validateSetName,
} from "./rule-sets.js";

// Admin API for packs, profiles, coverage matrix, and configuration audit log (eu05b).
// Reads are open to viewer & admin; all writes (including dry-run /api/profiles/resolve and
// /api/packs/import) are admin-only via registerAuthGuard. Every write appends to audit_log.

const DEFAULT_SET = "default";
const MAX_EXTENDS_DEPTH = 8;
const MAX_DETAIL_LEN = 200;
const COUNTRY_RE = /^[A-Z]{2}$/;
const KNOWN_DOMAINS = ["hr", "insurance", "finance", "health", "legal", "public"] as const;
const VALID_DOMAINS = new Set<string>(KNOWN_DOMAINS);

export interface PackSpecJson {
  id: string;
  country?: string;
  category?: string;
  confidence?: string;
  label?: string;
  display?: string;
  title?: Record<string, string>;
  builtin_alias?: string;
  default_off?: boolean;
  vectors?: {
    text?: { in: string; out: string | null }[];
  };
}

export interface PackJsonDoc {
  pack?: string;
  version?: string;
  kind?: string;
  title?: Record<string, string>;
  countries?: string[];
  languages?: string[];
  reviewed?: boolean;
  sources?: { url: string; accessed?: string }[];
  specs?: PackSpecJson[];
}

export interface ProfileOverride {
  enabled?: boolean;
  action?: string;
}

export interface ProfileDoc {
  schema: number;
  name: string;
  title?: string;
  extends?: string;
  countries?: string[];
  domains?: string[];
  sensitivity?: "strict" | "balanced" | "quiet";
  label_mode?: "" | "category" | "specific";
  mode?: "enforce" | "shadow";
  include?: string[];
  overrides?: Record<string, ProfileOverride>;
  allowlist?: string[];
}

export interface ProfileNotice {
  code: string;
  pack?: string;
  rule?: string;
  message: string;
}

export interface ResolvedRuleView {
  rule_id: number;
  key: string;
  kind: string;
  pack?: string;
  country?: string;
  category?: string;
  confidence?: string;
  label: string;
  enabled: boolean;
}

export interface ResolutionView {
  name: string;
  countries: string[];
  domains: string[];
  sensitivity: "strict" | "balanced" | "quiet";
  label_mode: "" | "category" | "specific";
  allowlist: string[];
  packs: string[];
  rules: ResolvedRuleView[];
  by_category: Record<string, number>;
  notices: ProfileNotice[];
}

interface PackRow {
  id: number;
  pack: string;
  version: string;
  kind: string;
  title: string;
  reviewed: number;
  installed_at: string;
  pack_json: string;
}

interface RuleDbRow {
  id: number;
  name: string;
  kind: string;
  pattern: string;
  label: string;
  enabled: number;
  pack_id: number | null;
  pack_name: string | null;
  spec_id: string | null;
  country: string | null;
  category: string | null;
  confidence: string | null;
  retired: number;
  display_name: string;
  title: string;
}

interface ProfileDbRow {
  id: number;
  name: string;
  json: string;
  applied_rule_set_id: number | null;
  applied_rule_set_name: string | null;
  modified: number;
  created_at: string;
  updated_at: string;
}

const hasTable = (db: DatabaseSync, name: string): boolean =>
  db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;

const hasCol = (db: DatabaseSync, table: string, col: string): boolean =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as unknown as { name: string }[]).some((c) => c.name === col);

function ensureSupportTables(db: DatabaseSync): void {
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS rule_set_allowlist (
      rule_set_id INTEGER NOT NULL REFERENCES rule_sets(id) ON DELETE CASCADE,
      entry       TEXT NOT NULL,
      PRIMARY KEY (rule_set_id, entry)
    );
    CREATE TABLE IF NOT EXISTS profiles (
      id                  INTEGER PRIMARY KEY AUTOINCREMENT,
      name                TEXT NOT NULL UNIQUE COLLATE NOCASE,
      json                TEXT NOT NULL,
      applied_rule_set_id INTEGER REFERENCES rule_sets(id) ON DELETE SET NULL,
      modified            INTEGER NOT NULL DEFAULT 0,
      created_at          TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS audit_log (
      id     INTEGER PRIMARY KEY AUTOINCREMENT,
      at     TEXT NOT NULL DEFAULT (datetime('now')),
      user   TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL,
      object TEXT NOT NULL DEFAULT '',
      detail TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_audit_log_at ON audit_log(at);
  `);
}

function truncateDetail(text: string): string {
  const clean = text.replace(/[\x00-\x1f\x7f]/g, " ").trim();
  return clean.length > MAX_DETAIL_LEN ? clean.slice(0, MAX_DETAIL_LEN) : clean;
}

export function appendAudit(db: DatabaseSync, user: string, action: string, object: string, detail: string): void {
  db.prepare("INSERT INTO audit_log (user, action, object, detail) VALUES (?, ?, ?, ?)").run(
    user,
    action,
    object,
    truncateDetail(detail),
  );
}

function parsePackJson(raw: string): PackJsonDoc | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as PackJsonDoc) : null;
  } catch {
    return null;
  }
}

function readPacks(db: DatabaseSync): PackRow[] {
  if (!hasTable(db, "rule_packs")) return [];
  const withJson = hasCol(db, "rule_packs", "pack_json");
  return db
    .prepare(
      `SELECT id, pack, version, kind, title, reviewed, installed_at, ${withJson ? "pack_json" : "'' AS pack_json"}
       FROM rule_packs ORDER BY pack`,
    )
    .all() as unknown as PackRow[];
}

function readAllRules(db: DatabaseSync): RuleDbRow[] {
  const have = new Set(
    (db.prepare("PRAGMA table_info(rules)").all() as unknown as { name: string }[]).map((c) => c.name),
  );
  const hasPack = have.has("pack_id") && hasTable(db, "rule_packs");
  const opt = (col: string, fallback: string) => (have.has(col) ? `r.${col} AS ${col}` : `${fallback} AS ${col}`);
  const sql = `
    SELECT r.id, r.name, r.kind, r.pattern, r.label, r.enabled,
           ${opt("pack_id", "NULL")},
           ${hasPack ? "p.pack AS pack_name" : "NULL AS pack_name"},
           ${opt("spec_id", "NULL")},
           ${opt("country", "NULL")},
           ${opt("category", "NULL")},
           ${opt("confidence", "NULL")},
           ${opt("retired", "0")},
           ${opt("display_name", "''")},
           ${opt("title", "''")}
    FROM rules r
    ${hasPack ? "LEFT JOIN rule_packs p ON p.id = r.pack_id" : ""}
    ORDER BY r.id`;
  return db.prepare(sql).all() as unknown as RuleDbRow[];
}

function buildPackView(row: PackRow, rules: RuleDbRow[], includeDetail: boolean) {
  const doc = parsePackJson(row.pack_json);
  const packRules = rules.filter((r) => r.pack_id === row.id && r.retired === 0);
  const byCategory: Record<string, number> = {};
  const byCountry: Record<string, number> = {};
  for (const r of packRules) {
    if (r.category) byCategory[r.category] = (byCategory[r.category] ?? 0) + 1;
    if (r.country) byCountry[r.country] = (byCountry[r.country] ?? 0) + 1;
  }
  const countries =
    doc?.countries && doc.countries.length > 0
      ? [...doc.countries]
      : [...new Set(packRules.map((r) => r.country).filter((c): c is string => !!c))].sort();
  const base = {
    pack: row.pack,
    version: row.version,
    kind: row.kind,
    title: row.title,
    reviewed: row.reviewed !== 0,
    countries,
    languages: doc?.languages ?? [],
    installed_at: row.installed_at,
    rule_count: packRules.length,
    by_category: byCategory,
    by_country: byCountry,
  };
  if (!includeDetail) return base;

  const specById = new Map<string, PackSpecJson>();
  const sampleTexts: string[] = [];
  const seenSample = new Set<string>();
  for (const sp of doc?.specs ?? []) {
    specById.set(sp.id, sp);
    for (const t of sp.vectors?.text ?? []) {
      if (t.out !== null && t.in && !seenSample.has(t.in) && sampleTexts.length < 10) {
        seenSample.add(t.in);
        sampleTexts.push(t.in);
      }
    }
  }
  return {
    ...base,
    sources: doc?.sources ?? [],
    sample_texts: sampleTexts,
    rules: packRules.map((r) => {
      const sp = r.spec_id ? specById.get(r.spec_id) : undefined;
      return {
        id: r.id,
        spec_id: r.spec_id,
        display_name: r.display_name || null,
        title: r.title || null,
        country: r.country || null,
        category: r.category || null,
        confidence: r.confidence || null,
        label: r.label,
        enabled: r.enabled !== 0,
        default_off: sp?.default_off === true,
      };
    }),
  };
}

function buildTemplates(packs: PackRow[], rules: RuleDbRow[]): ProfileDoc[] {
  const out: ProfileDoc[] = [
    {
      schema: 1,
      name: "company-base",
      title: "Company base (EU core)",
      include: ["eu-core"],
      sensitivity: "balanced",
      label_mode: "category",
    },
  ];
  const countries = new Set<string>();
  for (const p of packs) {
    if (p.kind !== "country") continue;
    const doc = parsePackJson(p.pack_json);
    if (doc?.countries && doc.countries.length > 0) {
      for (const cc of doc.countries) countries.add(cc);
    } else {
      for (const r of rules) {
        if (r.pack_id === p.id && r.retired === 0 && r.country) countries.add(r.country);
      }
    }
  }
  for (const cc of [...countries].sort()) {
    out.push({
      schema: 1,
      name: `office-${cc.toLowerCase()}`,
      title: `Office (${cc})`,
      extends: "company-base",
      countries: [cc],
      sensitivity: "balanced",
      label_mode: "category",
    });
  }
  return out;
}

function validateProfileDoc(body: Record<string, unknown>, requireName = true): ProfileDoc {
  const schema = body.schema === undefined ? 1 : body.schema;
  if (schema !== 1) throw badRequest("schema must be 1");
  let name = "";
  if (requireName || Object.hasOwn(body, "name")) {
    name = validateSetName(body.name);
  }
  const title = body.title === undefined ? undefined : String(body.title).slice(0, 120);
  let ext: string | undefined;
  if (body.extends !== undefined && body.extends !== "") {
    if (typeof body.extends !== "string" || body.extends.length > 64) {
      throw badRequest("extends must be a profile name");
    }
    ext = body.extends;
  }
  let countries: string[] | undefined;
  if (body.countries !== undefined) {
    if (!Array.isArray(body.countries) || body.countries.some((c) => typeof c !== "string" || !COUNTRY_RE.test(c))) {
      throw badRequest("countries must be a list of 2-letter uppercase ISO codes");
    }
    countries = [...new Set(body.countries as string[])];
  }
  let domains: string[] | undefined;
  if (body.domains !== undefined) {
    if (!Array.isArray(body.domains) || body.domains.some((d) => typeof d !== "string" || !VALID_DOMAINS.has(d))) {
      throw badRequest(`domains must be a subset of: ${KNOWN_DOMAINS.join(", ")}`);
    }
    domains = [...new Set(body.domains as string[])];
  }
  const sensitivity =
    body.sensitivity === undefined || body.sensitivity === ""
      ? undefined
      : validateSensitivity(body.sensitivity);
  const labelMode =
    body.label_mode === undefined || body.label_mode === ""
      ? undefined
      : validateLabelMode(body.label_mode);
  const mode =
    body.mode === undefined || body.mode === ""
      ? undefined
      : validateRuleSetMode(body.mode);
  let include: string[] | undefined;
  if (body.include !== undefined) {
    if (!Array.isArray(body.include) || body.include.some((x) => typeof x !== "string" || x === "")) {
      throw badRequest("include must be a list of pack ids");
    }
    include = [...new Set(body.include as string[])];
  }
  let overrides: Record<string, ProfileOverride> | undefined;
  if (body.overrides !== undefined) {
    if (typeof body.overrides !== "object" || body.overrides === null || Array.isArray(body.overrides)) {
      throw badRequest("overrides must be an object");
    }
    overrides = {};
    for (const [k, v] of Object.entries(body.overrides as Record<string, unknown>)) {
      if (typeof v !== "object" || v === null || Array.isArray(v)) {
        throw badRequest(`overrides.${k} must be an object`);
      }
      const o = v as Record<string, unknown>;
      const entry: ProfileOverride = {};
      if (o.enabled !== undefined) {
        if (typeof o.enabled !== "boolean") throw badRequest(`overrides.${k}.enabled must be true or false`);
        entry.enabled = o.enabled;
      }
      if (o.action !== undefined) {
        if (typeof o.action !== "string") throw badRequest(`overrides.${k}.action must be a string`);
        entry.action = o.action;
      }
      overrides[k] = entry;
    }
  }
  const allowlist = body.allowlist === undefined ? undefined : validateAllowlistEntries(body.allowlist);
  return {
    schema: 1,
    name,
    ...(title !== undefined && title !== "" ? { title } : {}),
    ...(ext !== undefined ? { extends: ext } : {}),
    ...(countries !== undefined ? { countries } : {}),
    ...(domains !== undefined ? { domains } : {}),
    ...(sensitivity !== undefined ? { sensitivity } : {}),
    ...(labelMode !== undefined ? { label_mode: labelMode } : {}),
    ...(mode !== undefined ? { mode } : {}),
    ...(include !== undefined ? { include } : {}),
    ...(overrides !== undefined ? { overrides } : {}),
    ...(allowlist !== undefined ? { allowlist } : {}),
  };
}

function union(a: string[], b: string[] | undefined): string[] {
  if (!b || b.length === 0) return a;
  const seen = new Set(a);
  const out = [...a];
  for (const s of b) {
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

export function resolveProfile(
  db: DatabaseSync,
  target: ProfileDoc,
  packs = readPacks(db),
  dbRules = readAllRules(db),
): ResolutionView {
  const parents = new Map<string, ProfileDoc>();
  for (const tpl of buildTemplates(packs, dbRules)) {
    parents.set(tpl.name.toLowerCase(), tpl);
  }
  const savedRows = db.prepare("SELECT name, json FROM profiles").all() as unknown as { name: string; json: string }[];
  for (const r of savedRows) {
    try {
      parents.set(r.name.toLowerCase(), JSON.parse(r.json) as ProfileDoc);
    } catch {
      // ignore corrupted row
    }
  }

  // Walk extends chain (cycle & depth check).
  const seen = new Set<string>([target.name.toLowerCase()]);
  const rev: ProfileDoc[] = [target];
  let cur = target;
  while (cur.extends) {
    if (rev.length > MAX_EXTENDS_DEPTH) {
      throw badRequest(`profile extends chain exceeds maximum depth (${MAX_EXTENDS_DEPTH})`);
    }
    const key = cur.extends.toLowerCase();
    if (seen.has(key)) throw badRequest(`profile extends cycle detected at "${cur.extends}"`);
    const parent = parents.get(key);
    if (!parent) throw badRequest(`parent profile "${cur.extends}" not found`);
    seen.add(key);
    rev.push(parent);
    cur = parent;
  }
  rev.reverse();

  let countries: string[] = [];
  let domains: string[] = [];
  let include: string[] = [];
  let allowlist: string[] = [];
  let sensitivity: "strict" | "balanced" | "quiet" | undefined;
  let labelMode: "" | "category" | "specific" | undefined;
  const overrides: Record<string, ProfileOverride> = {};

  for (const layer of rev) {
    countries = union(countries, layer.countries);
    domains = union(domains, layer.domains);
    include = union(include, layer.include);
    allowlist = union(allowlist, layer.allowlist);
    if (layer.sensitivity) sensitivity = layer.sensitivity;
    if (layer.label_mode) labelMode = layer.label_mode;
    if (layer.overrides) {
      for (const [k, v] of Object.entries(layer.overrides)) overrides[k] = v;
    }
  }
  const finalSens = sensitivity ?? "balanced";
  const finalLabelMode = labelMode ?? "category";
  const notices: ProfileNotice[] = [];

  if (domains.includes("health") && finalSens !== "strict") {
    notices.push({
      code: "health_strict_recommended",
      message: "Health data includes special-category data; strict sensitivity is recommended.",
    });
  }

  const packById = new Map<string, PackRow>();
  const packDocs = new Map<string, PackJsonDoc | null>();
  const packSpecs = new Map<string, { pack: PackRow; spec: PackSpecJson }>();
  const countryPacks = new Map<string, PackRow[]>();
  const dbBySpec = new Map<string, RuleDbRow>();
  const dbByBuiltin = new Map<string, RuleDbRow>();
  const dbByName = new Map<string, RuleDbRow>();

  for (const r of dbRules) {
    if (r.spec_id) dbBySpec.set(r.spec_id, r);
    else if (r.kind === "builtin") {
      dbByBuiltin.set(r.pattern, r);
      dbByName.set(r.name, r);
    } else {
      dbByName.set(r.name, r);
    }
  }

  for (const p of packs) {
    packById.set(p.pack, p);
    const doc = parsePackJson(p.pack_json);
    packDocs.set(p.pack, doc);
    const pCountries =
      doc?.countries && doc.countries.length > 0
        ? doc.countries
        : [...new Set(dbRules.filter((r) => r.pack_id === p.id && r.retired === 0 && r.country).map((r) => r.country!))];
    if (p.kind === "country") {
      for (const cc of pCountries) {
        countryPacks.set(cc, [...(countryPacks.get(cc) ?? []), p]);
      }
    }
    if (doc?.specs) {
      for (const sp of doc.specs) packSpecs.set(sp.id, { pack: p, spec: sp });
    } else {
      for (const r of dbRules) {
        if (r.pack_id === p.id && r.retired === 0 && r.spec_id) {
          packSpecs.set(r.spec_id, {
            pack: p,
            spec: {
              id: r.spec_id,
              country: r.country ?? undefined,
              category: r.category ?? undefined,
              confidence: r.confidence ?? undefined,
              label: r.label,
            },
          });
        }
      }
    }
  }

  const countrySet = new Set(countries);
  const includeSet = new Set(include);
  const selectedPacks = new Set<string>();
  const unreviewedNoticed = new Set<string>();
  const noticeUnreviewed = (p: PackRow) => {
    if (p.reviewed !== 0 || unreviewedNoticed.has(p.pack)) return;
    unreviewedNoticed.add(p.pack);
    notices.push({
      code: "unreviewed_pack",
      pack: p.pack,
      message: `Pack ${p.pack} is unreviewed; verify in shadow mode before enforcing.`,
    });
  };

  for (const cc of countries) {
    if ((countryPacks.get(cc) ?? []).length === 0) {
      notices.push({
        code: "missing_country_pack",
        message: `No country pack is installed for ${cc}; only EU core rules for ${cc} apply.`,
      });
    }
  }

  for (const p of packs) {
    const doc = packDocs.get(p.pack);
    const pCountries =
      doc?.countries && doc.countries.length > 0
        ? doc.countries
        : [...new Set(dbRules.filter((r) => r.pack_id === p.id && r.retired === 0 && r.country).map((r) => r.country!))];
    if (p.kind === "country") {
      if (includeSet.has(p.pack) || pCountries.some((cc) => countrySet.has(cc))) selectedPacks.add(p.pack);
    } else if (p.pack === "eu-core") {
      if (includeSet.has("eu-core") || countrySet.size > 0) selectedPacks.add(p.pack);
    } else if (p.kind === "domain") {
      const dom = p.pack.replace(/^domain-/, "");
      if (includeSet.has(p.pack) || domains.includes(dom)) selectedPacks.add(p.pack);
    } else if (includeSet.has(p.pack)) {
      selectedPacks.add(p.pack);
    }
  }

  for (const d of domains) {
    const packId = `domain-${d}`;
    if (!packById.has(packId)) {
      notices.push({ code: "missing_domain_pack", pack: packId, message: `Domain pack ${packId} is not installed yet.` });
    }
  }

  const orderedPacks = [...selectedPacks].sort();
  const selectedSpecs = new Map<string, ResolvedRuleView>();
  const aliasedBuiltins = new Set<string>();
  const euCoreExplicitOnly = includeSet.has("eu-core") && countrySet.size === 0;

  for (const packId of orderedPacks) {
    const p = packById.get(packId)!;
    noticeUnreviewed(p);
    const doc = packDocs.get(packId);
    const specs: PackSpecJson[] =
      doc?.specs ??
      dbRules
        .filter((r) => r.pack_id === p.id && r.retired === 0 && r.spec_id)
        .map((r) => ({
          id: r.spec_id!,
          country: r.country ?? undefined,
          category: r.category ?? undefined,
          confidence: r.confidence ?? undefined,
          label: r.label,
        }));
    for (const sp of specs) {
      if (p.pack === "eu-core" && !euCoreExplicitOnly && sp.country !== "EU" && !countrySet.has(sp.country ?? "")) {
        continue;
      }
      const ov = Object.hasOwn(overrides, sp.id) ? overrides[sp.id] : undefined;
      if (ov?.enabled !== undefined) {
        if (!ov.enabled) continue;
      } else if (sp.default_off) {
        continue;
      }
      const row = dbBySpec.get(sp.id);
      if (!row || row.retired !== 0) continue;
      selectedSpecs.set(sp.id, {
        rule_id: row.id,
        key: sp.id,
        kind: "pack",
        pack: p.pack,
        country: sp.country,
        category: sp.category,
        confidence: sp.confidence,
        label: row.label,
        enabled: true,
      });
      if (sp.builtin_alias) aliasedBuiltins.add(sp.builtin_alias);
    }
  }

  for (const key of Object.keys(overrides).sort()) {
    const ov = overrides[key];
    const ref = packSpecs.get(key);
    if (ref) {
      if (ov.enabled === true && !selectedSpecs.has(key)) {
        const row = dbBySpec.get(key);
        if (row && row.retired === 0) {
          noticeUnreviewed(ref.pack);
          if (!selectedPacks.has(ref.pack.pack)) {
            selectedPacks.add(ref.pack.pack);
            orderedPacks.push(ref.pack.pack);
            orderedPacks.sort();
          }
          selectedSpecs.set(key, {
            rule_id: row.id,
            key: ref.spec.id,
            kind: "pack",
            pack: ref.pack.pack,
            country: ref.spec.country,
            category: ref.spec.category,
            confidence: ref.spec.confidence,
            label: row.label,
            enabled: true,
          });
          if (ref.spec.builtin_alias) aliasedBuiltins.add(ref.spec.builtin_alias);
        }
      } else if (ov.enabled === false) {
        selectedSpecs.delete(key);
      }
      continue;
    }
    const bi = dbByBuiltin.get(key) ?? dbByName.get(key);
    if (bi) {
      if (bi.kind === "builtin" && ov.enabled === true && bi.enabled === 0) {
        notices.push({
          code: "disabled_builtin",
          rule: bi.pattern,
          message: `Built-in rule "${bi.name}" is switched off globally on the Rules page; switch it on there for it to run.`,
        });
      }
      continue;
    }
    notices.push({ code: "unknown_override", rule: key, message: `Unknown rule or spec "${key}" in overrides.` });
  }

  const outRules: ResolvedRuleView[] = [];
  for (const r of dbRules) {
    if (r.spec_id || r.retired !== 0) continue;
    const ov = Object.hasOwn(overrides, r.pattern)
      ? overrides[r.pattern]
      : Object.hasOwn(overrides, r.name)
        ? overrides[r.name]
        : undefined;
    if (ov?.enabled === false) continue;
    if (r.kind === "builtin" && aliasedBuiltins.has(r.pattern)) continue;
    if (r.enabled === 0) continue;
    outRules.push({
      rule_id: r.id,
      key: r.kind === "builtin" ? r.pattern : r.name,
      kind: r.kind,
      label: r.label,
      enabled: true,
    });
  }
  for (const id of [...selectedSpecs.keys()].sort()) outRules.push(selectedSpecs.get(id)!);

  const byCategory: Record<string, number> = {};
  for (const r of outRules) {
    const cat = r.category || r.label || "OTHER";
    byCategory[cat] = (byCategory[cat] ?? 0) + 1;
  }

  return {
    name: target.name,
    countries,
    domains,
    sensitivity: finalSens,
    label_mode: finalLabelMode,
    allowlist,
    packs: orderedPacks,
    rules: outRules,
    by_category: byCategory,
    notices,
  };
}

export function registerPacksAndProfiles(app: FastifyInstance, db: DatabaseSync, deps: RelayDeps): void {
  ensureSupportTables(db);
  const relay = createRelay(deps);
  const withSens = hasCol(db, "rule_sets", "sensitivity");
  const withLabel = hasCol(db, "rule_sets", "label_mode");
  const withMode = hasCol(db, "rule_sets", "mode");

  const listProfileRows = db.prepare(`
    SELECT p.id, p.name, p.json, p.applied_rule_set_id, s.name AS applied_rule_set_name,
           p.modified, p.created_at, p.updated_at
    FROM profiles p LEFT JOIN rule_sets s ON s.id = p.applied_rule_set_id
    ORDER BY p.name COLLATE NOCASE, p.id`);
  const findProfileRow = db.prepare(`
    SELECT p.id, p.name, p.json, p.applied_rule_set_id, s.name AS applied_rule_set_name,
           p.modified, p.created_at, p.updated_at
    FROM profiles p LEFT JOIN rule_sets s ON s.id = p.applied_rule_set_id
    WHERE p.id = ?`);

  const profileView = (row: ProfileDbRow) => ({
    id: row.id,
    name: row.name,
    profile: JSON.parse(row.json) as ProfileDoc,
    applied_rule_set_id: row.applied_rule_set_id,
    applied_rule_set_name: row.applied_rule_set_name ?? null,
    modified: row.modified !== 0,
    created_at: row.created_at,
    updated_at: row.updated_at,
  });

  const applyToRuleSet = (
    profileDoc: ProfileDoc,
    resolution: ResolutionView,
    existingRow: ProfileDbRow | undefined,
    force: boolean,
    clients: string[] | undefined,
    requestedMode: "enforce" | "shadow" | undefined,
    confirmEnforce: boolean,
    actor: string,
  ): number => {
    let setId: number | undefined;
    if (existingRow?.applied_rule_set_id) {
      const still = db.prepare("SELECT id FROM rule_sets WHERE id = ?").get(existingRow.applied_rule_set_id) as
        | { id: number }
        | undefined;
      if (still) setId = still.id;
    }
    if (setId === undefined) {
      const byName = db
        .prepare("SELECT id FROM rule_sets WHERE lower(name) = lower(?)")
        .get(profileDoc.name) as { id: number } | undefined;
      if (byName) {
        if (!force) throw conflict(`a rule set named "${profileDoc.name}" already exists; pass force: true to overwrite`);
        setId = byName.id;
      }
    }
    let curMode: "enforce" | "shadow" | undefined;
    if (setId !== undefined) {
      if (withMode) {
        const mRow = db.prepare("SELECT mode FROM rule_sets WHERE id = ?").get(setId) as { mode: string } | undefined;
        curMode = mRow?.mode === "shadow" ? "shadow" : "enforce";
      }
      if (requestedMode === "enforce" && curMode === "shadow" && !confirmEnforce) {
        throw badRequest("turning a rule set from shadow to enforce requires confirm: true");
      }
      db.prepare("UPDATE rule_sets SET name = ?, all_rules = 0 WHERE id = ?").run(profileDoc.name, setId);
    } else {
      setId = Number(
        db.prepare("INSERT INTO rule_sets (name, all_rules) VALUES (?, 0)").run(profileDoc.name).lastInsertRowid,
      );
    }
    if (withSens) {
      db.prepare("UPDATE rule_sets SET sensitivity = ? WHERE id = ?").run(resolution.sensitivity, setId);
    }
    if (withLabel) {
      db.prepare("UPDATE rule_sets SET label_mode = ? WHERE id = ?").run(resolution.label_mode, setId);
    }
    if (withMode && requestedMode !== undefined) {
      db.prepare("UPDATE rule_sets SET mode = ? WHERE id = ?").run(requestedMode, setId);
      if (curMode !== undefined && curMode !== requestedMode) {
        appendAudit(
          db,
          actor,
          requestedMode === "enforce" ? "rule_set.enforce" : "rule_set.shadow",
          profileDoc.name,
          `rule_set_id=${setId} mode=${curMode}->${requestedMode}`,
        );
      } else if (curMode === undefined && requestedMode === "shadow") {
        appendAudit(db, actor, "rule_set.shadow", profileDoc.name, `rule_set_id=${setId} mode=shadow`);
      }
    }
    db.prepare("DELETE FROM rule_set_rules WHERE rule_set_id = ?").run(setId);
    const insMember = db.prepare("INSERT INTO rule_set_rules (rule_set_id, rule_id) VALUES (?, ?)");
    const seenIds = new Set<number>();
    for (const r of resolution.rules) {
      if (seenIds.has(r.rule_id)) continue;
      seenIds.add(r.rule_id);
      insMember.run(setId, r.rule_id);
    }
    db.prepare("DELETE FROM rule_set_allowlist WHERE rule_set_id = ?").run(setId);
    const insAllow = db.prepare("INSERT INTO rule_set_allowlist (rule_set_id, entry) VALUES (?, ?)");
    for (const e of resolution.allowlist) insAllow.run(setId, e);
    if (clients !== undefined) {
      db.prepare("DELETE FROM client_rule_sets WHERE rule_set_id = ?").run(setId);
      const unassign = db.prepare("DELETE FROM client_rule_sets WHERE client = ?");
      const assign = db.prepare("INSERT INTO client_rule_sets (client, rule_set_id) VALUES (?, ?)");
      for (const c of clients) {
        unassign.run(c);
        assign.run(c, setId);
      }
    }
    return setId;
  };

  // ---- Packs ----
  app.get("/api/packs", async () => {
    const packs = readPacks(db);
    const rules = readAllRules(db);
    return packs.map((p) => buildPackView(p, rules, false));
  });

  app.get<{ Params: { pack: string } }>("/api/packs/:pack", async (req) => {
    const packs = readPacks(db);
    const row = packs.find((p) => p.pack === req.params.pack);
    if (!row) throw notFound("pack not found");
    return buildPackView(row, readAllRules(db), true);
  });

  app.post("/api/packs/import", async (req, reply) => {
    const body = objectBody(req.body);
    const res = await relay({ method: "POST", path: "/packs/import", body });
    if (res.status >= 400) return reply.code(res.status).send(res.payload);
    const p = res.payload as { pack?: string; version?: string };
    const packId = typeof p?.pack === "string" ? p.pack : String(body.pack ?? "");
    const ver = typeof p?.version === "string" ? p.version : String(body.version ?? "");
    appendAudit(db, req.user?.username ?? "", "pack.import", packId, `version=${ver}`);
    const row = readPacks(db).find((x) => x.pack === packId);
    reply.code(201);
    return row ? buildPackView(row, readAllRules(db), true) : res.payload;
  });

  // ---- Profiles ----
  app.get("/api/profiles/templates", async () => buildTemplates(readPacks(db), readAllRules(db)));

  app.get("/api/profiles", async () => (listProfileRows.all() as unknown as ProfileDbRow[]).map(profileView));

  app.post("/api/profiles/resolve", async (req) => {
    const doc = validateProfileDoc(objectBody(req.body), true);
    return resolveProfile(db, doc);
  });

  app.post("/api/profiles", async (req, reply) => {
    const body = objectBody(req.body);
    const doc = validateProfileDoc(body, true);
    const force = body.force === true;
    const clients = body.clients === undefined ? undefined : validateClients(body.clients);

    const createdId = inTransaction(db, () => {
      if (db.prepare("SELECT 1 FROM profiles WHERE lower(name) = lower(?)").get(doc.name)) {
        throw conflict("a profile with this name already exists");
      }
      const resolution = resolveProfile(db, doc);
      const setId = applyToRuleSet(
        doc,
        resolution,
        undefined,
        force,
        clients,
        doc.mode,
        body.confirm === true,
        req.user?.username ?? "",
      );
      const id = Number(
        db
          .prepare("INSERT INTO profiles (name, json, applied_rule_set_id, modified) VALUES (?, ?, ?, 0)")
          .run(doc.name, JSON.stringify(doc), setId).lastInsertRowid,
      );
      appendAudit(
        db,
        req.user?.username ?? "",
        "profile.create",
        doc.name,
        `rule_set_id=${setId} rules=${resolution.rules.length} sensitivity=${resolution.sensitivity}`,
      );
      return { id, resolution };
    });

    const row = findProfileRow.get(createdId.id) as unknown as ProfileDbRow;
    reply.code(201);
    return { ...profileView(row), resolution: createdId.resolution };
  });

  app.put<{ Params: { id: string } }>("/api/profiles/:id", async (req) => {
    const id = parseId(req.params.id);
    const body = objectBody(req.body);
    const force = body.force === true;
    const clients = body.clients === undefined ? undefined : validateClients(body.clients);

    const result = inTransaction(db, () => {
      const existing = findProfileRow.get(id) as unknown as ProfileDbRow | undefined;
      if (!existing) throw notFound("profile not found");
      if (existing.modified !== 0 && !force) {
        throw conflict("the applied rule set was modified by hand; pass force: true to overwrite");
      }
      const doc = validateProfileDoc({ ...body, name: body.name ?? existing.name }, true);
      const dup = db.prepare("SELECT id FROM profiles WHERE lower(name) = lower(?) AND id <> ?").get(doc.name, id);
      if (dup) throw conflict("a profile with this name already exists");
      const resolution = resolveProfile(db, doc);
      const setId = applyToRuleSet(
        doc,
        resolution,
        existing,
        force,
        clients,
        doc.mode,
        body.confirm === true,
        req.user?.username ?? "",
      );
      db.prepare(
        "UPDATE profiles SET name = ?, json = ?, applied_rule_set_id = ?, modified = 0, updated_at = datetime('now') WHERE id = ?",
      ).run(doc.name, JSON.stringify(doc), setId, id);
      appendAudit(
        db,
        req.user?.username ?? "",
        "profile.update",
        doc.name,
        `rule_set_id=${setId} rules=${resolution.rules.length} sensitivity=${resolution.sensitivity}`,
      );
      return resolution;
    });

    const row = findProfileRow.get(id) as unknown as ProfileDbRow;
    return { ...profileView(row), resolution: result };
  });

  app.post<{ Params: { id: string } }>("/api/profiles/:id/apply", async (req) => {
    const id = parseId(req.params.id);
    const body = req.body === undefined || req.body === null ? {} : objectBody(req.body);
    const force = body.force === true;

    const resolution = inTransaction(db, () => {
      const existing = findProfileRow.get(id) as unknown as ProfileDbRow | undefined;
      if (!existing) throw notFound("profile not found");
      if (existing.modified !== 0 && !force) {
        throw conflict("the applied rule set was modified by hand; pass force: true to overwrite");
      }
      const doc = JSON.parse(existing.json) as ProfileDoc;
      const requestedMode = body.mode === undefined ? doc.mode : validateRuleSetMode(body.mode);
      const res = resolveProfile(db, doc);
      const setId = applyToRuleSet(
        doc,
        res,
        existing,
        force,
        undefined,
        requestedMode,
        body.confirm === true,
        req.user?.username ?? "",
      );
      db.prepare(
        "UPDATE profiles SET applied_rule_set_id = ?, modified = 0, updated_at = datetime('now') WHERE id = ?",
      ).run(setId, id);
      appendAudit(
        db,
        req.user?.username ?? "",
        "profile.apply",
        doc.name,
        `rule_set_id=${setId} rules=${res.rules.length} sensitivity=${res.sensitivity}`,
      );
      return res;
    });

    const row = findProfileRow.get(id) as unknown as ProfileDbRow;
    return { ...profileView(row), resolution };
  });

  app.delete<{ Params: { id: string } }>("/api/profiles/:id", async (req, reply) => {
    const id = parseId(req.params.id);
    inTransaction(db, () => {
      const existing = findProfileRow.get(id) as unknown as ProfileDbRow | undefined;
      if (!existing) throw notFound("profile not found");
      db.prepare("DELETE FROM profiles WHERE id = ?").run(id);
      appendAudit(db, req.user?.username ?? "", "profile.delete", existing.name, "");
    });
    return reply.code(204).send();
  });

  // ---- Coverage matrix ----
  app.get("/api/coverage", async (req) => {
    const profileName = readString(req.query, "profile", 80);
    const ruleSetParam = readString(req.query, "rule_set_id", 20);
    if (profileName !== undefined && ruleSetParam !== undefined) {
      throw badRequest("pass either profile or rule_set_id, not both");
    }

    const packs = readPacks(db);
    const allRules = readAllRules(db);
    const packReviewed = new Map(packs.map((p) => [p.id, p.reviewed !== 0]));
    const packRules = allRules.filter((r) => r.spec_id && r.retired === 0);
    const builtinRules = allRules.filter((r) => r.kind === "builtin" && !r.spec_id && r.retired === 0);

    let activeIds: Set<string>;
    let activeBuiltinNames: Set<string>;
    if (profileName !== undefined) {
      const saved = db
        .prepare("SELECT json FROM profiles WHERE lower(name) = lower(?)")
        .get(profileName) as { json: string } | undefined;
      let doc: ProfileDoc | undefined;
      if (saved) doc = JSON.parse(saved.json) as ProfileDoc;
      else doc = buildTemplates(packs, allRules).find((t) => t.name.toLowerCase() === profileName.toLowerCase());
      if (!doc) throw notFound("profile not found");
      const res = resolveProfile(db, doc, packs, allRules);
      activeIds = new Set(res.rules.filter((r) => r.kind === "pack").map((r) => r.key));
      activeBuiltinNames = new Set(res.rules.filter((r) => r.kind === "builtin").map((r) => r.key));
    } else if (ruleSetParam !== undefined) {
      const setId = parseId(ruleSetParam, "rule_set_id");
      const set = db.prepare("SELECT id, all_rules FROM rule_sets WHERE id = ?").get(setId) as
        | { id: number; all_rules: number }
        | undefined;
      if (!set) throw notFound("rule set not found");
      if (set.all_rules !== 0) {
        activeIds = new Set(packRules.filter((r) => r.enabled !== 0).map((r) => r.spec_id!));
        activeBuiltinNames = new Set(builtinRules.filter((r) => r.enabled !== 0).map((r) => r.pattern));
      } else {
        const memberIds = new Set(
          (db.prepare("SELECT rule_id FROM rule_set_rules WHERE rule_set_id = ?").all(setId) as { rule_id: number }[]).map(
            (m) => m.rule_id,
          ),
        );
        activeIds = new Set(packRules.filter((r) => memberIds.has(r.id)).map((r) => r.spec_id!));
        activeBuiltinNames = new Set(builtinRules.filter((r) => memberIds.has(r.id)).map((r) => r.pattern));
      }
    } else {
      activeIds = new Set(packRules.map((r) => r.spec_id!));
      activeBuiltinNames = new Set(builtinRules.map((r) => r.pattern));
    }

    // Treat pack twins of built-in detectors (e.g. fi.hetu / fi.ytunnus) as active when the built-in is active.
    const twinAlias: Record<string, string> = { "fi.hetu": "hetu", "fi.ytunnus": "ytunnus" };
    const isSpecActive = (specId: string) =>
      activeIds.has(specId) || (twinAlias[specId] !== undefined && activeBuiltinNames.has(twinAlias[specId]));

    // Countries that have full national packs (not just a single EU VAT spec).
    const packCountrySet = new Set<string>(["EU"]);
    for (const p of packs) {
      if (p.kind !== "country") continue;
      const doc = parsePackJson(p.pack_json);
      if (doc?.countries && doc.countries.length > 0) {
        for (const cc of doc.countries) packCountrySet.add(cc);
      } else {
        for (const r of packRules) {
          if (r.pack_id === p.id && r.country) packCountrySet.add(r.country);
        }
      }
    }
    const packCountries = [...packCountrySet].sort((a, b) =>
      a === "EU" ? -1 : b === "EU" ? 1 : a.localeCompare(b),
    );

    const countrySet = new Set<string>();
    const categorySet = new Set<string>();
    const cellMap = new Map<
      string,
      {
        country: string;
        category: string;
        total: number;
        active: number;
        reviewed: boolean;
        rules: { id: number; spec_id: string; display_name: string | null; confidence: string | null; active: boolean }[];
      }
    >();

    for (const r of packRules) {
      const country = r.country || "EU";
      const category = r.category || "OTHER";
      countrySet.add(country);
      categorySet.add(category);
      const key = `${country}\0${category}`;
      let cell = cellMap.get(key);
      if (!cell) {
        cell = { country, category, total: 0, active: 0, reviewed: true, rules: [] };
        cellMap.set(key, cell);
      }
      const active = isSpecActive(r.spec_id!);
      cell.total++;
      if (active) cell.active++;
      if (r.pack_id !== null && !packReviewed.get(r.pack_id)) cell.reviewed = false;
      cell.rules.push({
        id: r.id,
        spec_id: r.spec_id!,
        display_name: r.display_name || null,
        confidence: r.confidence || null,
        active,
      });
    }

    const countries = [...countrySet].sort((a, b) => (a === "EU" ? -1 : b === "EU" ? 1 : a.localeCompare(b)));
    const categories = [...categorySet].sort();
    const cells = [...cellMap.values()].map((c) => ({
      ...c,
      status: c.active === 0 ? "none" : c.reviewed ? "covered" : "experimental",
    }));

    const universalGroups: { id: string; title: string; items: { key: string; name: string; active: boolean; source: string }[] }[] = [
      { id: "contact", title: "Contact & people", items: [] },
      { id: "banking", title: "Banking & payment", items: [] },
      { id: "secrets", title: "Secrets & credentials", items: [] },
      { id: "network", title: "Network & telecom", items: [] },
      { id: "trade", title: "Company & trade", items: [] },
    ];
    const groupById = new Map(universalGroups.map((g) => [g.id, g]));
    const builtinGroup: Record<string, string> = {
      email: "contact",
      phone: "contact",
      name: "contact",
      org: "contact",
      iban: "banking",
      card: "banking",
      api_key: "secrets",
      aws_key: "secrets",
      jwt: "secrets",
      private_key: "secrets",
      secret_assign: "secrets",
      secret_unknown: "secrets",
      secret_unknown_any: "secrets",
      ipv4: "network",
    };
    for (const b of builtinRules) {
      const gid = builtinGroup[b.pattern];
      if (!gid) continue;
      groupById.get(gid)!.items.push({
        key: b.pattern,
        name: b.display_name || b.name,
        active: activeBuiltinNames.has(b.pattern),
        source: "built-in",
      });
    }
    for (const r of packRules) {
      if ((r.country || "EU") !== "EU") continue;
      if (r.category === "TAX_ID") continue; // VAT specs live in the matrix rows.
      const gid =
        r.category === "BANK"
          ? "banking"
          : r.category === "OTHER" && (r.pack_name === "eu-telecom" || r.spec_id?.startsWith("eu.im") || r.spec_id?.startsWith("eu.msisdn"))
            ? "network"
            : "trade";
      groupById.get(gid)!.items.push({
        key: r.spec_id!,
        name: r.display_name || r.spec_id!,
        active: isSpecActive(r.spec_id!),
        source: r.pack_name || "eu",
      });
    }
    const universal = universalGroups.filter((g) => g.items.length > 0);

    const inherited_by_category: Record<string, { label: string; rules: string[] }> = {
      BANK: { label: "IBAN, card, SEPA, RF ref (built-in / EU)", rules: ["iban", "card", "eu.sepa_creditor_id", "eu.rf_reference", "eu.bic"] },
      COMPANY_ID: { label: "EORI, LEI (EU-wide)", rules: ["eu.eori", "eu.lei"] },
      PHONE: { label: "Phone (built-in E.164)", rules: ["phone"] },
    };

    return { countries, pack_countries: packCountries, categories, cells, universal, inherited_by_category };
  });

  // ---- Audit log ----
  app.get("/api/audit", async (req) => {
    const { limit, before } = readPaging(req.query);
    const action = readString(req.query, "action", 80);
    const where = new SqlWhere();
    if (before !== null) where.add("id < ?", before);
    if (action !== undefined) where.add("action = ?", action);
    const rows = db
      .prepare(`SELECT id, at, user, action, object, detail FROM audit_log${where.sql} ORDER BY id DESC LIMIT ?`)
      .all(...where.params, limit + 1) as unknown as {
      id: number;
      at: string;
      user: string;
      action: string;
      object: string;
      detail: string;
    }[];
    return pageOf(rows, limit);
  });
}

// Re-export type guard if needed externally.
export type { SQLInputValue };
