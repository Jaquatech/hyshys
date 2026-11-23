// Types, API calls and pure helpers for the Tester page (contract v2). Kept apart from lib/api.ts and lib/types.ts.

import { api } from "./api";
import { draftsToRules, type DraftRule } from "./tester";
import type { Rule, RuleKind, TestResponse } from "./types";

export const MAX_DRAFTS = 10;

// One built-in detector as the proxy knows it (GET /api/rules/builtin).
export interface BuiltinRule {
  name: string;
  label: string;
  pattern: string;
  validated: boolean;
}

export type TesterRuleKind = "keyword" | "regex" | "builtin";

// A rule sent to POST /api/test. Built-ins are sent as kind "builtin" with the built-in name as pattern.
export interface TesterRuleInput {
  name: string;
  kind: TesterRuleKind;
  pattern: string;
  label: string;
}

// One request: the text and the rules to run, drafts first. include_saved is never sent.
export interface TesterRequest {
  text: string;
  rules: TesterRuleInput[];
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

export const listBuiltinRules = () => api<BuiltinRule[]>("GET", "/rules/builtin");

export const runTester = (req: TesterRequest, signal?: AbortSignal) =>
  api<TesterResponse>("POST", "/test", req, signal);

// Engine order of the saved rules: keyword, then regex, then built-ins in the order of GET /api/rules/builtin.
// Custom rules keep ascending id order. Built-ins unknown to the list go last.
const KIND_RANK: Record<RuleKind, number> = { keyword: 0, regex: 1, builtin: 2 };

export function enginePriority(rules: readonly Rule[], builtins: readonly BuiltinRule[]): Rule[] {
  const position = new Map<string, number>(builtins.map((b, i): [string, number] => [b.name, i]));
  const builtinPos = (r: Rule) => position.get(r.pattern) ?? builtins.length;
  return [...rules].sort(
    (a, b) =>
      KIND_RANK[a.kind] - KIND_RANK[b.kind] ||
      (a.kind === "builtin" ? builtinPos(a) - builtinPos(b) : 0) ||
      a.id - b.id,
  );
}

function ruleToInput(rule: Rule): TesterRuleInput {
  return { name: rule.name, kind: rule.kind, pattern: rule.pattern, label: rule.label };
}

// Drafts first (rows without a pattern are dropped), then the selected saved rules in engine order.
export function buildRunRules(drafts: readonly DraftRule[], selectedInOrder: readonly Rule[]): TesterRuleInput[] {
  return [...draftsToRules(drafts), ...selectedInOrder.map(ruleToInput)];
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

// The selection of saved rules survives a reload of the page in the same browser session.
const SELECTION_KEY = "hyshys.tester.selection";

export function readSelection(): number[] | null {
  try {
    const raw = window.sessionStorage.getItem(SELECTION_KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.filter((id): id is number => typeof id === "number");
  } catch {
    return null;
  }
}

export function writeSelection(ids: readonly number[]): void {
  try {
    window.sessionStorage.setItem(SELECTION_KEY, JSON.stringify(ids));
  } catch {
    // Storage can be blocked (private mode, quota); the selection then lasts until the page is left.
  }
}
