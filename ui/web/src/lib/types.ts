// Shapes of the admin API (ui/src/routes/*.ts). Keep in step with the server.

export interface Page<T> {
  items: T[];
  next_before: number | null;
}

export interface PageParams {
  limit?: number;
  before?: number;
}

export interface Health {
  status: string;
  name: string;
}

export type RuleKind = "builtin" | "regex" | "keyword";

export interface Rule {
  id: number;
  name: string;
  kind: RuleKind;
  pattern: string;
  label: string;
  enabled: boolean;
  // Pack rules only (kind builtin, name and pattern are the spec id). Missing or null for other rules.
  pack?: string | null;
  country?: string | null;
  // ui14: the list name from the spec (shown instead of `name`), the spec's English title and its category.
  display_name?: string | null;
  title?: string | null;
  category?: string | null;
  confidence?: string | null;
  // The spec is gone from every pack: the rule is never used and cannot be switched on or added to a set.
  retired?: boolean;
  // st02b: when the rule runs. Missing means pre.
  stage?: RuleStage;
}

export type RuleStage = "pre" | "post";

export interface RuleCreate {
  name: string;
  kind: "regex" | "keyword";
  pattern: string;
  label: string;
  enabled?: boolean;
  stage?: RuleStage;
}

export interface RuleUpdate {
  name?: string;
  pattern?: string;
  label?: string;
  enabled?: boolean;
  stage?: RuleStage;
}

// A debug row. original/cleaned/matches are JSON columns, returned parsed (or as the raw string).
export interface DebugEvent {
  id: number;
  ts: string;
  client: string | null;
  model: string | null;
  original: unknown;
  cleaned: unknown;
  matches: unknown;
}

export interface EventRecord {
  id: number;
  session_id: string | null;
  ts: string;
  client: string | null;
  model: string | null;
  hits: number;
  status: number | null;
  duration_ms: number | null;
}

export interface Stats {
  events_total: number;
  events_last_hour: number;
  hits_total: number;
  debug_total: number;
  sessions_total: number;
  top_models: { model: string; count: number }[];
}

export interface TestRuleInput {
  name: string;
  kind: "regex" | "keyword";
  pattern: string;
  label: string;
}

export interface TestRequest {
  text: string;
  rules?: TestRuleInput[];
  include_saved?: boolean;
  sensitivity?: "strict" | "balanced" | "quiet";
  label_mode?: "" | "category" | "specific";
}

export interface TestWhy {
  tier: "T0" | "T1" | "T2";
  keyword?: string;
  distance?: number;
}

// start/end are BYTE offsets into the UTF-8 text; use byteToCharOffsets before slicing JS strings.
export interface TestMatch {
  rule_name: string;
  label: string;
  placeholder: string;
  start: number;
  end: number;
  value: string;
  why?: TestWhy;
}

export interface TestNeedContext {
  rule_name: string;
  start: number;
  end: number;
  keywords: string[];
}

export interface TestRuleStat {
  name: string;
  label: string;
  candidates: number;
  matches: number;
  context_rejected?: number;
  micros: number;
}

export interface TestResponse {
  cleaned: string;
  matches: TestMatch[];
  needs_context?: TestNeedContext[];
  rules: TestRuleStat[];
  errors: string[];
  total_micros: number;
}
