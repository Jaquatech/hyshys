import type { TestlabCase, TestlabCaseInput, TestlabField } from "@/lib/api-testlab";

// Pure helpers for the Test lab page. The server and the proxy (internal/testlab) have the final say.

export const KEEP = "keep";

// Generators that work without parameters, the fallback when the list cannot be loaded.
export const FALLBACK_GENERATORS = [
  "email", "ipv4", "phone", "msisdn", "api_key", "fi_business_id", "name", "card", "imei", "imsi", "hetu", "iban",
  "text", "int", "decimal", "bool", "uuid", "timestamp", "fixed", "list", "sequence", "template",
];

export interface Leaf {
  path: string;
  name: string; // the last key, what a suggestion is based on
  kind: "string" | "number" | "boolean";
  value: unknown;
}

// Every string, number and boolean of the example as a path (`a.b`, `items[*].x`). An array is described by its first
// element, like the proxy's `[*]`.
export function leafPaths(message: unknown): Leaf[] {
  const out: Leaf[] = [];
  const walk = (v: unknown, path: string, name: string) => {
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      if (path !== "") out.push({ path, name, kind: typeof v as Leaf["kind"], value: v });
    } else if (Array.isArray(v)) {
      if (v.length > 0) walk(v[0], `${path}[*]`, name);
    } else if (typeof v === "object" && v !== null) {
      for (const [k, child] of Object.entries(v)) walk(child, path === "" ? k : `${path}.${k}`, k);
    }
  };
  walk(message, "", "");
  return out;
}

const SUGGESTIONS: [RegExp, string][] = [
  [/e?-?mail/i, "email"],
  [/msisdn/i, "msisdn"],
  [/imsi/i, "imsi"],
  [/imei/i, "imei"],
  [/iban/i, "iban"],
  [/hetu|ssn|personal_?id|henkilotunnus/i, "hetu"],
  [/card|pan$/i, "card"],
  [/phone|mobile|tel$|puhelin/i, "phone"],
  [/(^|_)ip(_?addr(ess)?|v4)?$/i, "ipv4"],
  [/y_?tunnus|business_?id|company_?id/i, "fi_business_id"],
  [/api_?key|token|secret|password/i, "api_key"],
  [/uuid|guid/i, "uuid"],
  [/name|nimi/i, "name"],
  [/(_at|_time|_date|date|time|timestamp)$/i, "timestamp"],
  [/(^|_)id$|(^|[a-z])Id$/, "sequence"],
  [/desc|note|comment|message|text|body|subject/i, "text"],
];

// A starting generator from the field name and the example's value type. "keep" when nothing fits.
export function suggestGenerator(name: string, kind: Leaf["kind"], value: unknown): string {
  if (kind === "boolean") return "bool";
  for (const [re, gen] of SUGGESTIONS) {
    if (!re.test(name)) continue;
    if (kind === "number" && !["int", "decimal"].includes(gen)) break;
    return gen;
  }
  if (kind === "number") return Number.isInteger(value) ? "int" : "decimal";
  return KEEP;
}

export interface Row {
  type: string;
  params: string; // JSON object text without path and type; "" for none
}

// Suggests both a generator type and sensible starter parameters (prefix/decimals) from a JSON leaf.
export function suggestRow(leaf: Leaf): Row {
  const type = suggestGenerator(leaf.name, leaf.kind, leaf.value);
  if (type === "sequence" && typeof leaf.value === "string") {
    const match = /^([A-Za-z]+[-_])/.exec(leaf.value);
    if (match) return { type, params: JSON.stringify({ prefix: match[1] }) };
  }
  if (type === "decimal" && typeof leaf.value === "number" && !Number.isInteger(leaf.value)) {
    const dec = String(leaf.value).split(".")[1]?.length ?? 2;
    return { type, params: JSON.stringify({ decimals: Math.min(Math.max(dec, 1), 6) }) };
  }
  return { type, params: "" };
}

// What the editor holds. Numbers stay text until saved, so a half-typed value is not lost.
export interface Draft {
  id: number | null; // null: not saved yet
  name: string;
  route_id: string;
  messageText: string;
  rows: Record<string, Row>;
  id_field: string;
  per_minute: string;
  total: string;
  seed: string;
}

export function parseMessage(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== "object" || value === null) return { ok: false, error: "The example must be a JSON object or array." };
    return { ok: true, value };
  } catch {
    return { ok: false, error: "The example is not valid JSON." };
  }
}

function rowOf(f: TestlabField): Row {
  const { path: _path, type, ...rest } = f;
  void _path;
  return { type, params: Object.keys(rest).length === 0 ? "" : JSON.stringify(rest) };
}

// Rows for the leaves that have none yet. `suggest` picks a generator from the field name, else the field is kept.
export function withRows(rows: Record<string, Row>, message: unknown, suggest: boolean): Record<string, Row> {
  const next = { ...rows };
  for (const leaf of leafPaths(message)) {
    if (next[leaf.path] === undefined) {
      next[leaf.path] = { type: suggest ? suggestGenerator(leaf.name, leaf.kind, leaf.value) : KEEP, params: "" };
    }
  }
  return next;
}

export function draftFromCase(c: TestlabCase): Draft {
  const rows: Record<string, Row> = {};
  for (const f of c.fields) rows[f.path] = rowOf(f);
  return {
    id: c.id,
    name: c.name,
    route_id: c.route_id,
    messageText: JSON.stringify(c.message, null, 2),
    rows: withRows(rows, c.message, false),
    id_field: c.id_field,
    per_minute: String(c.per_minute),
    total: String(c.total),
    seed: String(c.seed),
  };
}

// The paths shown in the field list: the example's, then saved ones that the example does not have.
export function rowPaths(d: Draft): string[] {
  const parsed = parseMessage(d.messageText);
  const leaves = parsed.ok ? leafPaths(parsed.value).map((l) => l.path) : [];
  const extra = Object.keys(d.rows).filter((p) => !leaves.includes(p));
  return [...leaves, ...extra];
}

export type BuildResult = { ok: true; input: TestlabCaseInput } | { ok: false; error: string };

function wholeNumber(text: string, name: string, min: number, max: number): number | string {
  const n = Number(text);
  if (text.trim() === "" || !Number.isInteger(n) || n < min || n > max) {
    return `${name} must be a whole number from ${min} to ${max}.`;
  }
  return n;
}

// The request body for save and preview. A field set to keep is left out.
export function buildInput(d: Draft, forPreview = false): BuildResult {
  const name = d.name.trim();
  if (!forPreview && (name.length < 1 || name.length > 80)) return { ok: false, error: "Name must be 1 to 80 characters." };
  if (d.route_id === "") return { ok: false, error: "Pick a relay route." };
  const msg = parseMessage(d.messageText);
  if (!msg.ok) return msg;
  const perMinute = wholeNumber(d.per_minute, "Messages per minute", 1, 600);
  if (typeof perMinute === "string") return { ok: false, error: perMinute };
  const total = wholeNumber(d.total, "Total", 1, 10000);
  if (typeof total === "string") return { ok: false, error: total };
  const seed = Number(d.seed);
  if (d.seed.trim() === "" || !Number.isSafeInteger(seed)) return { ok: false, error: "Seed must be a whole number." };

  const fields: TestlabField[] = [];
  for (const path of rowPaths(d)) {
    const row = d.rows[path];
    if (row === undefined || row.type === KEEP) continue;
    let params: Record<string, unknown> = {};
    if (row.params.trim() !== "") {
      try {
        const parsed: unknown = JSON.parse(row.params);
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not an object");
        params = parsed as Record<string, unknown>;
      } catch {
        return { ok: false, error: `Parameters of ${path} must be a JSON object, for example {"min": 1}.` };
      }
    }
    // path and type first, as saved cases store them, and never overridden by the parameters.
    fields.push(Object.assign({ path, type: row.type }, params, { path, type: row.type }));
  }
  return {
    ok: true,
    input: {
      name: name === "" ? "preview" : name,
      route_id: d.route_id,
      message: msg.value,
      fields,
      id_field: d.id_field.trim(),
      per_minute: perMinute,
      total,
      seed,
    },
  };
}

// Is the editor different from the saved case? A new case is always unsaved.
export function isDirty(d: Draft, saved: TestlabCase | undefined): boolean {
  if (d.id === null || saved === undefined) return true;
  const built = buildInput(d);
  if (!built.ok) return true;
  const { input } = built;
  return (
    JSON.stringify(input.message) !== JSON.stringify(saved.message) ||
    JSON.stringify(input.fields) !== JSON.stringify(saved.fields.map((f) => ({ ...f }))) ||
    input.name !== saved.name ||
    input.route_id !== saved.route_id ||
    input.id_field !== saved.id_field ||
    input.per_minute !== saved.per_minute ||
    input.total !== saved.total ||
    input.seed !== saved.seed
  );
}

// ---- Starting templates (reference messages and generators from tl01, docs/TESTLAB.md) ----

export interface Template {
  key: "sales" | "ticket" | "mobile";
  label: string;
  note: string;
  route: string; // the route id the template is usually paired with
  message: unknown;
  fields: TestlabField[];
  id_field: string;
  per_minute: number;
  total: number;
}

const list = (...values: string[]): Record<string, unknown> => ({ type: "list", values });

export const TEMPLATES: Template[] = [
  {
    key: "sales",
    label: "Sales",
    note: "Orders with a customer name, e-mail, phone and IBAN.",
    route: "sales",
    message: {
      order_id: "SO-10001",
      order_date: "2026-12-07T10:15:00+02:00",
      office: "Helsinki",
      product: "Gateway",
      quantity: 3,
      amount: 1249.5,
      channel: "web",
      customer_name: "Matti Esimerkki",
      customer_email: "matti@example.com",
      customer_phone: "+358401234567",
      iban: "FI2112345600000785",
    },
    fields: [
      { path: "order_id", type: "sequence", prefix: "SO-" },
      { path: "order_date", type: "timestamp", from: "2026-11-20T00:00:00Z", to: "2026-12-21T23:59:59Z" },
      { path: "office", ...list("Helsinki", "Oulu", "Tampere") } as TestlabField,
      { path: "product", ...list("Gateway", "License", "Router X2", "Sensor") } as TestlabField,
      { path: "quantity", type: "int", min: 1, max: 20 },
      { path: "amount", type: "decimal", min: 25, max: 2500, decimals: 2 },
      { path: "channel", ...list("web", "phone", "partner") } as TestlabField,
      { path: "customer_name", type: "name" },
      { path: "customer_email", type: "email" },
      { path: "customer_phone", type: "phone" },
      { path: "iban", type: "iban" },
    ],
    id_field: "",
    per_minute: 60,
    total: 100,
  },
  {
    key: "ticket",
    label: "Ticket",
    note: "Service desk tickets with a free-text description that holds an IP address and a phone number.",
    route: "tickets",
    message: {
      ticket_id: "INC-20001",
      created_at: "2026-12-07T09:02:00+02:00",
      priority: "P2",
      status: "Resolved",
      category: "Network",
      team: "Service Desk",
      resolution_minutes: 95,
      sla_met: true,
      requester_name: "Liisa Testaaja",
      requester_email: "liisa@example.com",
      description: "VPN fails from 192.0.2.10, call me on +358501234567",
    },
    fields: [
      { path: "ticket_id", type: "sequence", prefix: "INC-" },
      { path: "created_at", type: "timestamp", from: "2026-11-20T00:00:00Z", to: "2026-12-21T23:59:59Z" },
      { path: "priority", ...list("P1", "P2", "P3", "P4") } as TestlabField,
      { path: "status", ...list("New", "In progress", "Resolved", "Closed") } as TestlabField,
      { path: "category", ...list("Network", "Hardware", "Software", "Access") } as TestlabField,
      { path: "team", ...list("Service Desk", "Network team", "Field service") } as TestlabField,
      { path: "resolution_minutes", type: "int", min: 5, max: 480 },
      { path: "sla_met", type: "bool" },
      { path: "requester_name", type: "name" },
      { path: "requester_email", type: "email" },
      { path: "description", type: "template", template: "VPN fails from {ipv4}, call me on {phone}" },
    ],
    id_field: "",
    per_minute: 60,
    total: 100,
  },
  {
    key: "mobile",
    label: "Mobile connection",
    note: "Connection records with a phone number (MSISDN), subscriber (IMSI) and device (IMEI) id.",
    route: "mobile",
    message: {
      event_id: "CDR-30001",
      start_time: "2026-12-07T08:45:12+02:00",
      connection_type: "data",
      network: "5G",
      region: "Uusimaa",
      duration_seconds: 340,
      data_mb: 18.254,
      dropped: false,
      msisdn: "+358441234567",
      imsi: "244120000000001",
      imei: "490154203237518",
      ip_address: "198.51.100.23",
    },
    fields: [
      { path: "event_id", type: "sequence", prefix: "CDR-" },
      { path: "start_time", type: "timestamp", from: "2026-11-20T00:00:00Z", to: "2026-12-21T23:59:59Z" },
      { path: "connection_type", ...list("data", "voice", "sms") } as TestlabField,
      { path: "network", ...list("4G", "5G") } as TestlabField,
      { path: "region", ...list("Uusimaa", "Pirkanmaa", "Varsinais-Suomi", "Pohjois-Pohjanmaa") } as TestlabField,
      { path: "duration_seconds", type: "int", min: 5, max: 3600 },
      { path: "data_mb", type: "decimal", min: 1, max: 500, decimals: 3 },
      { path: "dropped", type: "bool" },
      { path: "msisdn", type: "msisdn" },
      { path: "imsi", type: "imsi" },
      { path: "imei", type: "imei" },
      { path: "ip_address", type: "ipv4" },
    ],
    id_field: "",
    per_minute: 120,
    total: 200,
  },
];

// A name that no saved case has: "Sales", then "Sales 2", "Sales 3", ...
export function freeName(base: string, taken: string[]): string {
  const lower = new Set(taken.map((n) => n.toLowerCase()));
  if (!lower.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base} ${i}`;
    if (!lower.has(candidate.toLowerCase())) return candidate;
  }
}

export function draftFromTemplate(t: Template, routes: string[], taken: string[]): Draft {
  const rows: Record<string, Row> = {};
  for (const f of t.fields) rows[f.path] = rowOf(f);
  return {
    id: null,
    name: freeName(t.label, taken),
    route_id: routes.includes(t.route) ? t.route : (routes[0] ?? ""),
    messageText: JSON.stringify(t.message, null, 2),
    rows: withRows(rows, t.message, false),
    id_field: t.id_field,
    per_minute: String(t.per_minute),
    total: String(t.total),
    seed: "1",
  };
}

// An empty case, for "start from nothing".
export function blankDraft(routes: string[], taken: string[]): Draft {
  const message = { id: "A-1", email: "matti@example.com", note: "hello" };
  return {
    id: null,
    name: freeName("New case", taken),
    route_id: routes[0] ?? "",
    messageText: JSON.stringify(message, null, 2),
    rows: withRows({}, message, true),
    id_field: "",
    per_minute: "60",
    total: "100",
    seed: "1",
  };
}

// ---- Token and key (memory only) ----

// The Authorization value: a token that already starts with "Bearer " is sent as it is.
export function authorizationValue(token: string): string | undefined {
  const t = token.trim();
  if (t === "") return undefined;
  return /^bearer\s/i.test(t) ? t : `Bearer ${t}`;
}

export interface Secrets {
  token: string;
  key: string;
}

// Per route, for as long as the page script lives (a reload clears it). Never written to localStorage,
// sessionStorage, the saved case or any request except Start.
const secrets = new Map<string, Secrets>();

export function getSecrets(route: string): Secrets {
  return secrets.get(route) ?? { token: "", key: "" };
}

export function setSecrets(route: string, value: Secrets): void {
  secrets.set(route, value);
}

export function clearSecrets(): void {
  secrets.clear();
}

// Which saved case started which job (the proxy's status names the job and route, not the case). Memory only.
const jobs = new Map<string, { caseId: number; name: string }>();

export function rememberJob(jobId: string | undefined, caseId: number, name: string): void {
  if (jobId !== undefined && jobId !== "") jobs.set(jobId, { caseId, name });
}

export function jobCase(jobId: string | undefined): { caseId: number; name: string } | undefined {
  return jobId === undefined ? undefined : jobs.get(jobId);
}
