// Types, API calls and pure helpers for the Playground page. Kept apart from lib/api.ts and lib/types.ts.

import { api } from "./api";
import type { RuleSet } from "./api-rule-sets";
import { draftsToRules, type DraftRule } from "./tester";
import type { Rule, TestResponse, TestRuleInput } from "./types";

export const MAX_DRAFTS = 10;

// One request. Without drafts only the text (and the rule set) is sent and the engine uses the set's rules. With
// drafts they are sent first and include_saved adds the set's own rules after them.
export interface TesterRequest {
  text: string;
  rule_set_id?: number;
  rules?: TestRuleInput[];
  include_saved?: boolean;
}

export interface TesterRuleStat {
  name: string;
  label: string;
  candidates: number;
  matches: number;
  micros: number;
  // Average nanoseconds per run of this rule (v2). Missing on older engines.
  nanos?: number;
}

export interface TesterResponse extends Omit<TestResponse, "rules"> {
  rules: TesterRuleStat[];
  total_nanos?: number;
}

export const runTester = (req: TesterRequest, signal?: AbortSignal) =>
  api<TesterResponse>("POST", "/test", req, signal);

// The value of the "default" entry when the database has no default row (id null): no rule_set_id is sent.
export const DEFAULT_SET_VALUE = "default";

export function setValue(set: RuleSet): string {
  return set.id === null ? DEFAULT_SET_VALUE : String(set.id);
}

// "name (N rules)". Only enabled rules count (disabled rules are in no set). Without the rule list the name stands alone.
export function setLabel(set: RuleSet, rules: readonly Rule[] | null): string {
  if (rules === null) return set.name;
  const enabled = rules.filter((r) => r.enabled);
  const count = set.all_rules ? enabled.length : enabled.filter((r) => set.rule_ids.includes(r.id)).length;
  return `${set.name} (${count} ${count === 1 ? "rule" : "rules"})`;
}

// The request for one run. `setId` null means the default rules (no rule_set_id).
export function buildRequest(text: string, setId: number | null, drafts: readonly DraftRule[]): TesterRequest {
  const req: TesterRequest = { text };
  if (setId !== null) req.rule_set_id = setId;
  const own = draftsToRules(drafts);
  if (own.length > 0) {
    req.rules = own;
    req.include_saved = true;
  }
  return req;
}

// Engine time for nanoseconds: "412 ns", "12.4 µs", "1.25 ms". "-" when zero or unknown.
export function formatNanos(nanos: number | null | undefined): string {
  if (nanos === undefined || nanos === null || !(nanos > 0)) return "-";
  if (nanos < 1000) return `${Math.round(nanos)} ns`;
  if (nanos < 1_000_000) return `${(nanos / 1000).toFixed(1)} µs`;
  return `${(nanos / 1_000_000).toFixed(2)} ms`;
}

// Table order: most matches first, then by name.
export function sortByHits(a: TesterRuleStat, b: TesterRuleStat): number {
  return b.matches - a.matches || a.name.localeCompare(b.name);
}
