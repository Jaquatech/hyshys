import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { badRequest, readString } from "../http.js";
import { resolveProfile, type ProfileDoc } from "./packs-profiles.js";

// DPO report (eu07b): GET /api/reports/dpo?from=&to=&format=json|csv|md.
// Strictly metadata and counts only — NEVER reads debug_events payload columns,
// testlab_cases.message, key hashes, encrypted API keys, or password hashes.

const COUNTS_ONLY_STATEMENT =
  "Counts only: no prompt text is stored. Live and shadow events record timestamps, client names, rule set names, HTTP status codes and rule hit counts only — never prompt text, matched values, API keys or replies.";

const PSEUDONYMISATION_STATEMENT =
  "Pseudonymisation, not anonymisation. HysHys replaces detected identifiers with reversible session placeholders (such as <EMAIL_1>) kept in memory for the session TTL so replies can be restored locally; under GDPR Article 4(5) this is pseudonymisation rather than irreversible anonymisation.";

const DEFAULT_DAYS = 30;
const DAY_MS = 86_400_000;
const VALID_FORMATS = new Set(["json", "csv", "md"]);
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const SQL_TIME_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

const hasTable = (db: DatabaseSync, name: string): boolean =>
  db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;

const hasCol = (db: DatabaseSync, table: string, col: string): boolean =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as unknown as { name: string }[]).some((c) => c.name === col);

function toSqlTime(d: Date): string {
  return d.toISOString().slice(0, 19).replace("T", " ");
}

function parseBoundary(raw: string | undefined, endOfDay: boolean, field: string): string | undefined {
  if (raw === undefined) return undefined;
  const s = raw.trim();
  if (s === "") return undefined;
  if (DATE_ONLY_RE.test(s)) {
    const iso = `${s}T${endOfDay ? "23:59:59" : "00:00:00"}Z`;
    const d = new Date(iso);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) {
      throw badRequest(`${field} must be a valid date or ISO timestamp`);
    }
    return toSqlTime(d);
  }
  if (SQL_TIME_RE.test(s)) {
    const d = new Date(s.replace(" ", "T") + "Z");
    if (Number.isNaN(d.getTime())) {
      throw badRequest(`${field} must be a valid date or ISO timestamp`);
    }
    return toSqlTime(d);
  }
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) {
    throw badRequest(`${field} must be a valid date or ISO timestamp`);
  }
  return toSqlTime(d);
}

function positiveIntEnv(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function csvCell(v: unknown): string {
  const s = String(v ?? "");
  if (/[",\r\n]/.test(s)) return `"${s.replaceAll('"', '""')}"`;
  return s;
}

export interface DpoReport {
  generated_at: string;
  period: { from: string; to: string };
  statements: {
    counts_only: string;
    pseudonymisation: string;
  };
  retention: {
    event_retention_days: number;
    debug_retention_hours: number;
    session_ttl_minutes: number;
    debug_runs_stored: number;
  };
  totals: {
    requests: number;
    enforce_requests: number;
    shadow_requests: number;
    hushed: number;
    would_hush: number;
  };
  by_client_and_rule_set: {
    client: string;
    rule_set: string;
    requests: number;
    enforce_requests: number;
    shadow_requests: number;
    hushed: number;
    would_hush: number;
  }[];
  by_category_and_country: {
    category: string;
    country: string;
    hushed: number;
    would_hush: number;
  }[];
  rule_sets: {
    id: number;
    name: string;
    all_rules: boolean;
    mode: "enforce" | "shadow";
    sensitivity: string;
    label_mode: string;
    rule_count: number;
    clients: string[];
    profile: string | null;
    profile_modified: boolean;
    created_at: string;
    last_change: { at: string; user: string; action: string; detail: string } | null;
  }[];
  packs: {
    pack: string;
    version: string;
    kind: string;
    title: string;
    reviewed: boolean;
    countries: string[];
    rule_count: number;
    installed_at: string;
  }[];
  not_detected: {
    disabled_builtins: { key: string; name: string; label: string }[];
    unreviewed_packs: { pack: string; version: string; rule_count: number }[];
    coverage_gaps: { rule_set: string; country: string; category: string; available_rules: number }[];
    profile_notices: { profile: string; code: string; message: string }[];
    scope_limits: string[];
  };
}

function buildDpoReport(
  db: DatabaseSync,
  env: Record<string, string | undefined>,
  from: string,
  to: string,
): DpoReport {
  const withShadow = hasCol(db, "events", "shadow");
  const withEventSet = hasCol(db, "events", "rule_set");
  const withRuleSetMode = hasCol(db, "rule_sets", "mode");
  const withRuleSetSens = hasCol(db, "rule_sets", "sensitivity");
  const withRuleSetLabel = hasCol(db, "rule_sets", "label_mode");
  const withRulePackCols = hasCol(db, "rules", "country") && hasCol(db, "rules", "category");
  const withSpecId = hasCol(db, "rules", "spec_id");
  const withRetired = hasCol(db, "rules", "retired");
  const withPacksTable = hasTable(db, "rule_packs");
  const withProfilesTable = hasTable(db, "profiles");
  const withAuditTable = hasTable(db, "audit_log");

  const debugRunsStored = hasTable(db, "debug_events")
    ? ((db.prepare("SELECT COUNT(*) AS n FROM debug_events").get() as { n: number }).n ?? 0)
    : 0;

  const totalsSql = withShadow
    ? `SELECT
         COUNT(*) AS requests,
         COALESCE(SUM(CASE WHEN shadow = 0 THEN 1 ELSE 0 END), 0) AS enforce_requests,
         COALESCE(SUM(CASE WHEN shadow = 1 THEN 1 ELSE 0 END), 0) AS shadow_requests,
         COALESCE(SUM(CASE WHEN shadow = 0 THEN hits ELSE 0 END), 0) AS hushed,
         COALESCE(SUM(CASE WHEN shadow = 1 THEN hits ELSE 0 END), 0) AS would_hush
       FROM events WHERE ts >= ? AND ts <= ?`
    : `SELECT
         COUNT(*) AS requests,
         COUNT(*) AS enforce_requests,
         0 AS shadow_requests,
         COALESCE(SUM(hits), 0) AS hushed,
         0 AS would_hush
       FROM events WHERE ts >= ? AND ts <= ?`;
  const totals = db.prepare(totalsSql).get(from, to) as unknown as DpoReport["totals"];

  const setExpr = withEventSet ? "COALESCE(NULLIF(e.rule_set, ''), rs.name, 'default')" : "COALESCE(rs.name, 'default')";
  const byClientSql = withShadow
    ? `SELECT
         COALESCE(e.client, '') AS client,
         ${setExpr} AS rule_set,
         COUNT(*) AS requests,
         COALESCE(SUM(CASE WHEN e.shadow = 0 THEN 1 ELSE 0 END), 0) AS enforce_requests,
         COALESCE(SUM(CASE WHEN e.shadow = 1 THEN 1 ELSE 0 END), 0) AS shadow_requests,
         COALESCE(SUM(CASE WHEN e.shadow = 0 THEN e.hits ELSE 0 END), 0) AS hushed,
         COALESCE(SUM(CASE WHEN e.shadow = 1 THEN e.hits ELSE 0 END), 0) AS would_hush
       FROM events e
       LEFT JOIN client_rule_sets crs ON crs.client = e.client
       LEFT JOIN rule_sets rs ON rs.id = crs.rule_set_id
       WHERE e.ts >= ? AND e.ts <= ?
       GROUP BY COALESCE(e.client, ''), ${setExpr}
       ORDER BY requests DESC, client ASC, rule_set ASC`
    : `SELECT
         COALESCE(e.client, '') AS client,
         ${setExpr} AS rule_set,
         COUNT(*) AS requests,
         COUNT(*) AS enforce_requests,
         0 AS shadow_requests,
         COALESCE(SUM(e.hits), 0) AS hushed,
         0 AS would_hush
       FROM events e
       LEFT JOIN client_rule_sets crs ON crs.client = e.client
       LEFT JOIN rule_sets rs ON rs.id = crs.rule_set_id
       WHERE e.ts >= ? AND e.ts <= ?
       GROUP BY COALESCE(e.client, ''), ${setExpr}
       ORDER BY requests DESC, client ASC, rule_set ASC`;
  const byClientAndRuleSet = db
    .prepare(byClientSql)
    .all(from, to) as unknown as DpoReport["by_client_and_rule_set"];

  // Map rule identifier -> { category, country } so event_rules counts aggregate accurately without multiplying rows.
  const metaRows = db
    .prepare(
      `SELECT name, kind, pattern, label,
              ${withSpecId ? "spec_id" : "NULL AS spec_id"},
              ${withRulePackCols ? "category, country" : "NULL AS category, NULL AS country"}
       FROM rules`,
    )
    .all() as unknown as {
    name: string;
    kind: string;
    pattern: string;
    label: string;
    spec_id: string | null;
    category: string | null;
    country: string | null;
  }[];
  const ruleMeta = new Map<string, { category: string; country: string }>();
  for (const r of metaRows) {
    const info = {
      category: r.category && r.category !== "" ? r.category : r.label || "OTHER",
      country: r.country && r.country !== "" ? r.country : "GLOBAL",
    };
    if (r.spec_id) ruleMeta.set(r.spec_id, info);
    if (r.kind === "builtin") ruleMeta.set(r.pattern, info);
    if (!ruleMeta.has(r.name)) ruleMeta.set(r.name, info);
  }

  const eventRuleRows = db
    .prepare(
      withShadow
        ? `SELECT er.rule_name AS rule_name, er.label AS label,
                  SUM(CASE WHEN e.shadow = 0 THEN er.hits ELSE 0 END) AS hushed,
                  SUM(CASE WHEN e.shadow = 1 THEN er.hits ELSE 0 END) AS would_hush
           FROM event_rules er JOIN events e ON e.id = er.event_id
           WHERE e.ts >= ? AND e.ts <= ?
           GROUP BY er.rule_name, er.label`
        : `SELECT er.rule_name AS rule_name, er.label AS label,
                  SUM(er.hits) AS hushed,
                  0 AS would_hush
           FROM event_rules er JOIN events e ON e.id = er.event_id
           WHERE e.ts >= ? AND e.ts <= ?
           GROUP BY er.rule_name, er.label`,
    )
    .all(from, to) as unknown as { rule_name: string; label: string; hushed: number; would_hush: number }[];

  const catCountryMap = new Map<string, { category: string; country: string; hushed: number; would_hush: number }>();
  for (const r of eventRuleRows) {
    const meta = ruleMeta.get(r.rule_name);
    const category = meta?.category || r.label || "OTHER";
    const country = meta?.country || "GLOBAL";
    const key = `${category}\0${country}`;
    const entry = catCountryMap.get(key) ?? { category, country, hushed: 0, would_hush: 0 };
    entry.hushed += Number(r.hushed);
    entry.would_hush += Number(r.would_hush);
    catCountryMap.set(key, entry);
  }
  const byCategoryAndCountry = [...catCountryMap.values()].sort(
    (a, b) =>
      b.hushed + b.would_hush - (a.hushed + a.would_hush) ||
      a.category.localeCompare(b.category) ||
      a.country.localeCompare(b.country),
  );

  // Rule sets & latest audit entry
  const setRows = db
    .prepare(
      `SELECT id, name, all_rules,
              ${withRuleSetMode ? "mode" : "'enforce' AS mode"},
              ${withRuleSetSens ? "sensitivity" : "'balanced' AS sensitivity"},
              ${withRuleSetLabel ? "label_mode" : "'' AS label_mode"},
              created_at
       FROM rule_sets
       ORDER BY (name = 'default') DESC, name COLLATE NOCASE`,
    )
    .all() as unknown as {
    id: number;
    name: string;
    all_rules: number;
    mode: string;
    sensitivity: string;
    label_mode: string;
    created_at: string;
  }[];

  const membersBySet = new Map<number, number[]>();
  for (const m of db.prepare("SELECT rule_set_id, rule_id FROM rule_set_rules").all() as {
    rule_set_id: number;
    rule_id: number;
  }[]) {
    membersBySet.set(m.rule_set_id, [...(membersBySet.get(m.rule_set_id) ?? []), m.rule_id]);
  }
  const clientsBySet = new Map<number, string[]>();
  for (const c of db.prepare("SELECT client, rule_set_id FROM client_rule_sets ORDER BY client").all() as {
    client: string;
    rule_set_id: number;
  }[]) {
    clientsBySet.set(c.rule_set_id, [...(clientsBySet.get(c.rule_set_id) ?? []), c.client]);
  }
  const profileBySet = new Map<number, { name: string; json: string; modified: number }>();
  const profileNotices: DpoReport["not_detected"]["profile_notices"] = [];
  if (withProfilesTable) {
    for (const p of db
      .prepare("SELECT name, json, applied_rule_set_id, modified FROM profiles")
      .all() as unknown as { name: string; json: string; applied_rule_set_id: number | null; modified: number }[]) {
      if (p.applied_rule_set_id !== null) {
        profileBySet.set(p.applied_rule_set_id, { name: p.name, json: p.json, modified: p.modified });
      }
      try {
        const doc = JSON.parse(p.json) as ProfileDoc;
        const resolved = resolveProfile(db, doc);
        for (const n of resolved.notices) {
          if (n.code === "missing_country_pack" || n.code === "missing_domain_pack" || n.code === "disabled_builtin") {
            profileNotices.push({ profile: p.name, code: n.code, message: n.message });
          }
        }
      } catch {
        // ignore unparseable profile JSON
      }
    }
  }
  const enabledRuleCount = (
    db
      .prepare(`SELECT COUNT(*) AS n FROM rules WHERE enabled = 1${withRetired ? " AND retired = 0" : ""}`)
      .get() as { n: number }
  ).n;

  const findLastAudit = withAuditTable
    ? db.prepare(
        "SELECT at, user, action, detail FROM audit_log WHERE lower(object) = lower(?) OR detail LIKE ? ORDER BY id DESC LIMIT 1",
      )
    : null;

  const ruleSets: DpoReport["rule_sets"] = setRows.map((s) => {
    const prof = profileBySet.get(s.id) ?? null;
    const members = membersBySet.get(s.id) ?? [];
    const lastRow = findLastAudit
      ? (findLastAudit.get(s.name, `%rule_set_id=${s.id}%`) as
          | { at: string; user: string; action: string; detail: string }
          | undefined)
      : undefined;
    return {
      id: s.id,
      name: s.name,
      all_rules: s.all_rules !== 0,
      mode: s.mode === "shadow" ? "shadow" : "enforce",
      sensitivity: s.sensitivity || "balanced",
      label_mode: s.label_mode || "",
      rule_count: s.all_rules !== 0 ? enabledRuleCount : members.length,
      clients: clientsBySet.get(s.id) ?? [],
      profile: prof?.name ?? null,
      profile_modified: prof !== null && prof.modified !== 0,
      created_at: s.created_at,
      last_change: lastRow ?? null,
    };
  });

  // Installed packs
  const packs: DpoReport["packs"] = [];
  const unreviewedPacks: DpoReport["not_detected"]["unreviewed_packs"] = [];
  if (withPacksTable) {
    const packRows = db
      .prepare(
        `SELECT id, pack, version, kind, title, reviewed, installed_at,
                ${hasCol(db, "rule_packs", "pack_json") ? "pack_json" : "'' AS pack_json"}
         FROM rule_packs ORDER BY pack`,
      )
      .all() as unknown as {
      id: number;
      pack: string;
      version: string;
      kind: string;
      title: string;
      reviewed: number;
      installed_at: string;
      pack_json: string;
    }[];
    const packCounts = new Map<number, number>();
    if (hasCol(db, "rules", "pack_id")) {
      for (const r of db
        .prepare(
          `SELECT pack_id, COUNT(*) AS n FROM rules WHERE pack_id IS NOT NULL${withRetired ? " AND retired = 0" : ""} GROUP BY pack_id`,
        )
        .all() as { pack_id: number; n: number }[]) {
        packCounts.set(r.pack_id, r.n);
      }
    }
    for (const p of packRows) {
      let countries: string[] = [];
      if (p.pack_json) {
        try {
          const parsed = JSON.parse(p.pack_json) as { countries?: string[] };
          if (Array.isArray(parsed.countries)) countries = parsed.countries;
        } catch {
          // ignore
        }
      }
      const ruleCount = packCounts.get(p.id) ?? 0;
      const reviewed = p.reviewed !== 0;
      packs.push({
        pack: p.pack,
        version: p.version,
        kind: p.kind,
        title: p.title,
        reviewed,
        countries,
        rule_count: ruleCount,
        installed_at: p.installed_at,
      });
      if (!reviewed) {
        unreviewedPacks.push({ pack: p.pack, version: p.version, rule_count: ruleCount });
      }
    }
  }

  // Disabled built-ins
  const disabledBuiltins = (
    db
      .prepare(
        `SELECT pattern AS key, name, label FROM rules
         WHERE kind = 'builtin'${withSpecId ? " AND spec_id IS NULL" : ""} AND enabled = 0
         ORDER BY pattern`,
      )
      .all() as unknown as { key: string; name: string; label: string }[]
  );

  // Coverage gaps per rule set (pack cells with 0 active rules)
  const coverageGaps: DpoReport["not_detected"]["coverage_gaps"] = [];
  if (withSpecId && withRulePackCols) {
    const packRules = db
      .prepare(
        `SELECT id, enabled, COALESCE(NULLIF(country, ''), 'EU') AS country, COALESCE(NULLIF(category, ''), 'OTHER') AS category
         FROM rules WHERE spec_id IS NOT NULL${withRetired ? " AND retired = 0" : ""}`,
      )
      .all() as unknown as { id: number; enabled: number; country: string; category: string }[];
    const cellTotals = new Map<string, { country: string; category: string; ruleIds: number[]; enabledCount: number }>();
    for (const r of packRules) {
      const key = `${r.country}\0${r.category}`;
      const cell = cellTotals.get(key) ?? { country: r.country, category: r.category, ruleIds: [], enabledCount: 0 };
      cell.ruleIds.push(r.id);
      if (r.enabled !== 0) cell.enabledCount++;
      cellTotals.set(key, cell);
    }
    const targetSets = setRows.filter((s) => s.all_rules === 0);
    const setsToCheck = targetSets.length > 0 ? targetSets : setRows.slice(0, 1);
    for (const s of setsToCheck) {
      const memberSet = new Set(membersBySet.get(s.id) ?? []);
      for (const cell of cellTotals.values()) {
        const active = s.all_rules !== 0 ? cell.enabledCount : cell.ruleIds.filter((id) => memberSet.has(id)).length;
        if (active === 0) {
          coverageGaps.push({
            rule_set: s.name,
            country: cell.country,
            category: cell.category,
            available_rules: cell.ruleIds.length,
          });
        }
      }
    }
    coverageGaps.sort(
      (a, b) =>
        a.rule_set.localeCompare(b.rule_set) ||
        a.country.localeCompare(b.country) ||
        a.category.localeCompare(b.category),
    );
  }

  return {
    generated_at: new Date().toISOString(),
    period: { from, to },
    statements: {
      counts_only: COUNTS_ONLY_STATEMENT,
      pseudonymisation: PSEUDONYMISATION_STATEMENT,
    },
    retention: {
      event_retention_days: positiveIntEnv(env.HYSHYS_EVENT_RETENTION_DAYS, 90),
      debug_retention_hours: positiveIntEnv(env.HYSHYS_DEBUG_RETENTION_HOURS, 24),
      session_ttl_minutes: 30,
      debug_runs_stored: debugRunsStored,
    },
    totals,
    by_client_and_rule_set: byClientAndRuleSet,
    by_category_and_country: byCategoryAndCountry,
    rule_sets: ruleSets,
    packs,
    not_detected: {
      disabled_builtins: disabledBuiltins,
      unreviewed_packs: unreviewedPacks,
      coverage_gaps: coverageGaps,
      profile_notices: profileNotices,
      scope_limits: [
        "Images, PDFs and binary attachments are not scanned.",
        "Free-form narrative context without structured identifiers or matching rules is not automatically detected.",
        "Jurisdictions and domain packs that are not installed are outside automatic detection.",
      ],
    },
  };
}

function renderMarkdown(r: DpoReport): string {
  const lines: string[] = [];
  lines.push("# HysHys DPO Report");
  lines.push("");
  lines.push(`- **Generated:** ${r.generated_at}`);
  lines.push(`- **Period (UTC):** ${r.period.from} to ${r.period.to}`);
  lines.push("");
  lines.push("## Counts only: no prompt text is stored");
  lines.push("");
  lines.push(r.statements.counts_only);
  lines.push("");
  lines.push("## Pseudonymisation, not anonymisation");
  lines.push("");
  lines.push(r.statements.pseudonymisation);
  lines.push("");
  lines.push("## Retention settings");
  lines.push("");
  lines.push(`- **Live event metadata retention:** ${r.retention.event_retention_days} days`);
  lines.push(`- **Debug dry-run payload retention:** ${r.retention.debug_retention_hours} hours`);
  lines.push(`- **In-memory session placeholder TTL:** ${r.retention.session_ttl_minutes} minutes`);
  lines.push(`- **Debug dry-runs currently stored:** ${r.retention.debug_runs_stored}`);
  lines.push("");
  lines.push("## Traffic summary");
  lines.push("");
  lines.push(`- **Total requests:** ${r.totals.requests}`);
  lines.push(`- **Enforced requests:** ${r.totals.enforce_requests} (${r.totals.hushed} values hushed)`);
  lines.push(`- **Shadow requests:** ${r.totals.shadow_requests} (${r.totals.would_hush} would-hush hits)`);
  lines.push("");
  lines.push("## Per client and rule set");
  lines.push("");
  if (r.by_client_and_rule_set.length === 0) {
    lines.push("No requests recorded in this period.");
  } else {
    lines.push("| Client | Rule set | Requests | Enforced | Shadow | Hushed | Would hush |");
    lines.push("| --- | --- | ---: | ---: | ---: | ---: | ---: |");
    for (const row of r.by_client_and_rule_set) {
      lines.push(
        `| ${row.client || "unknown"} | ${row.rule_set} | ${row.requests} | ${row.enforce_requests} | ${row.shadow_requests} | ${row.hushed} | ${row.would_hush} |`,
      );
    }
  }
  lines.push("");
  lines.push("## Hushed values by category and country");
  lines.push("");
  if (r.by_category_and_country.length === 0) {
    lines.push("No rule hits recorded in this period.");
  } else {
    lines.push("| Category | Country | Hushed | Would hush |");
    lines.push("| --- | --- | ---: | ---: |");
    for (const row of r.by_category_and_country) {
      lines.push(`| ${row.category} | ${row.country} | ${row.hushed} | ${row.would_hush} |`);
    }
  }
  lines.push("");
  lines.push("## Rule sets and last change");
  lines.push("");
  lines.push("| Rule set | Mode | Sensitivity | Label mode | Rules | Profile | Last change |");
  lines.push("| --- | --- | --- | --- | ---: | --- | --- |");
  for (const s of r.rule_sets) {
    const last = s.last_change
      ? `${s.last_change.at} (${s.last_change.action}${s.last_change.user ? ` by ${s.last_change.user}` : ""})`
      : "—";
    const prof = s.profile ? `${s.profile}${s.profile_modified ? " (modified)" : ""}` : "—";
    lines.push(`| ${s.name} | ${s.mode} | ${s.sensitivity} | ${s.label_mode || "default"} | ${s.rule_count} | ${prof} | ${last} |`);
  }
  lines.push("");
  lines.push("## Installed rule packs");
  lines.push("");
  if (r.packs.length === 0) {
    lines.push("No rule packs installed.");
  } else {
    lines.push("| Pack | Version | Kind | Review status | Countries | Rules |");
    lines.push("| --- | --- | --- | --- | --- | ---: |");
    for (const p of r.packs) {
      lines.push(
        `| ${p.pack} | ${p.version} | ${p.kind} | ${p.reviewed ? "reviewed" : "unreviewed"} | ${p.countries.join(", ") || "—"} | ${p.rule_count} |`,
      );
    }
  }
  lines.push("");
  lines.push("## What is not detected");
  lines.push("");
  for (const limit of r.not_detected.scope_limits) {
    lines.push(`- ${limit}`);
  }
  if (r.not_detected.disabled_builtins.length > 0) {
    lines.push("");
    lines.push("### Disabled built-in detectors");
    for (const b of r.not_detected.disabled_builtins) {
      lines.push(`- ${b.name} (\`${b.key}\`, label \`${b.label}\`)`);
    }
  }
  if (r.not_detected.unreviewed_packs.length > 0) {
    lines.push("");
    lines.push("### Unreviewed rule packs");
    for (const p of r.not_detected.unreviewed_packs) {
      lines.push(`- \`${p.pack}\` ${p.version} (${p.rule_count} rules)`);
    }
  }
  if (r.not_detected.profile_notices.length > 0) {
    lines.push("");
    lines.push("### Profile gaps");
    for (const n of r.not_detected.profile_notices) {
      lines.push(`- **${n.profile}:** ${n.message}`);
    }
  }
  if (r.not_detected.coverage_gaps.length > 0) {
    lines.push("");
    lines.push(`### Coverage gaps (${r.not_detected.coverage_gaps.length} inactive country/category cells)`);
    const sample = r.not_detected.coverage_gaps.slice(0, 50);
    for (const g of sample) {
      lines.push(`- ${g.rule_set}: ${g.country} / ${g.category} (${g.available_rules} available, 0 active)`);
    }
    if (r.not_detected.coverage_gaps.length > sample.length) {
      lines.push(`- … and ${r.not_detected.coverage_gaps.length - sample.length} more inactive cells.`);
    }
  }
  lines.push("");
  return lines.join("\n");
}

function renderCsv(r: DpoReport): string {
  const rows: unknown[][] = [
    ["section", "name", "secondary", "mode", "requests", "hushed", "would_hush", "detail"],
    ["statement", "counts_only", "", "", "", "", "", r.statements.counts_only],
    ["statement", "pseudonymisation", "", "", "", "", "", r.statements.pseudonymisation],
    ["retention", "event_retention_days", "", "", r.retention.event_retention_days, "", "", "days"],
    ["retention", "debug_retention_hours", "", "", r.retention.debug_retention_hours, "", "", "hours"],
    ["retention", "session_ttl_minutes", "", "", r.retention.session_ttl_minutes, "", "", "minutes"],
    ["retention", "debug_runs_stored", "", "", r.retention.debug_runs_stored, "", "", "count"],
  ];
  for (const c of r.by_client_and_rule_set) {
    rows.push(["client_rule_set", c.client || "unknown", c.rule_set, "", c.requests, c.hushed, c.would_hush, ""]);
  }
  for (const c of r.by_category_and_country) {
    rows.push(["category_country", c.category, c.country, "", "", c.hushed, c.would_hush, ""]);
  }
  for (const s of r.rule_sets) {
    const detail = s.last_change ? `${s.last_change.at} ${s.last_change.action}` : "";
    rows.push(["rule_set", s.name, s.profile ?? "", s.mode, s.rule_count, "", "", detail]);
  }
  for (const p of r.packs) {
    rows.push(["pack", p.pack, p.version, p.reviewed ? "reviewed" : "unreviewed", p.rule_count, "", "", p.countries.join(" ")]);
  }
  for (const b of r.not_detected.disabled_builtins) {
    rows.push(["not_detected", "disabled_builtin", b.key, "", "", "", "", b.name]);
  }
  for (const g of r.not_detected.coverage_gaps) {
    rows.push(["not_detected", "coverage_gap", `${g.country}/${g.category}`, g.rule_set, g.available_rules, "", "", "0 active"]);
  }
  return rows.map((line) => line.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function registerReports(
  app: FastifyInstance,
  db: DatabaseSync,
  opts: { env: Record<string, string | undefined> },
): void {
  app.get("/api/reports/dpo", async (req, reply) => {
    const formatRaw = readString(req.query, "format", 10) ?? "json";
    if (!VALID_FORMATS.has(formatRaw)) {
      throw badRequest("format must be json, csv or md");
    }
    const toParam = parseBoundary(readString(req.query, "to", 40), true, "to");
    const fromParam = parseBoundary(readString(req.query, "from", 40), false, "from");

    const now = new Date();
    const to = toParam ?? toSqlTime(now);
    const toDate = new Date(to.replace(" ", "T") + "Z");
    const from = fromParam ?? toSqlTime(new Date(toDate.getTime() - DEFAULT_DAYS * DAY_MS));
    if (from > to) {
      throw badRequest("from must be before or equal to to");
    }

    const report = buildDpoReport(db, opts.env, from, to);
    if (formatRaw === "md") {
      return reply
        .header("content-type", "text/markdown; charset=utf-8")
        .header("content-disposition", 'attachment; filename="hyshys-dpo-report.md"')
        .send(renderMarkdown(report));
    }
    if (formatRaw === "csv") {
      return reply
        .header("content-type", "text/csv; charset=utf-8")
        .header("content-disposition", 'attachment; filename="hyshys-dpo-report.csv"')
        .send(renderCsv(report));
    }
    return report;
  });
}
