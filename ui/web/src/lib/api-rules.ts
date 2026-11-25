import { ApiError, api, createRule } from "@/lib/api";
import { NAME_MAX } from "@/lib/rulebuilder";
import type { Rule, RuleCreate, TestMatch } from "@/lib/types";

// Shapes the rules inbox needs beyond types.ts, and the calls for them. Kept apart from api.ts and types.ts
// so the other pages are not touched. Paths are under /api, like every other call.

// A built-in detector as the proxy describes it. `name` is the key that built-in rows store in `pattern`.
export interface BuiltinRule {
  name: string;
  label: string;
  pattern: string;
  validated: boolean;
}

// A rule that is only tested, never saved. kind "builtin" uses the built-in name as the pattern.
export interface DraftRule {
  name: string;
  kind: "builtin" | "regex" | "keyword";
  pattern: string;
  label: string;
}

export interface DraftTestRequest {
  text: string;
  rules: DraftRule[];
}

export interface DraftRuleStat {
  name: string;
  label: string;
  candidates: number;
  matches: number;
  micros: number;
  nanos?: number;
}

// start/end are UTF-8 byte offsets; convert them with byteToCharOffsets before slicing a JavaScript string.
export interface DraftTestResponse {
  cleaned: string;
  matches: TestMatch[];
  rules: DraftRuleStat[];
  errors: string[];
  total_micros: number;
  total_nanos?: number;
}

export const listBuiltinRules = () => api<BuiltinRule[]>("GET", "/rules/builtin");

// Hits per rule name over the last `hours`, split into `buckets` slices (oldest first). Rules without hits are
// missing from the answer (GET /api/rules/hits).
export type RuleHits = Record<string, number[]>;

export const HITS_HOURS = 24;
export const HITS_BUCKETS = 12;

export const getRuleHits = (hours = HITS_HOURS, buckets = HITS_BUCKETS, signal?: AbortSignal) =>
  api<RuleHits>("GET", `/rules/hits?hours=${hours}&buckets=${buckets}`, undefined, signal);

export const testDraftRules = (req: DraftTestRequest, signal?: AbortSignal) =>
  api<DraftTestResponse>("POST", "/test", req, signal);

const COPY_ATTEMPTS = 50;

// "<base> (copy)" for the first copy, "<base> (copy) 2", "<base> (copy) 3" and so on after that.
// The base is cut short when needed so the name stays within NAME_MAX.
export function copyName(base: string, attempt: number): string {
  const suffix = attempt <= 1 ? " (copy)" : ` (copy) ${attempt}`;
  return `${base.slice(0, NAME_MAX - suffix.length)}${suffix}`;
}

// True when the server refused a rule because its name is taken: 409, or a 400 whose message is about the name.
export function isNameConflict(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  return err.status === 409 || (err.status === 400 && /name/i.test(err.message));
}

// Creates a copy of a rule, trying "(copy)", "(copy) 2", ... until the server accepts a free name.
// Any other error is thrown as it is.
export async function duplicateRule(base: string, body: Omit<RuleCreate, "name">): Promise<Rule> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await createRule({ ...body, name: copyName(base, attempt) });
    } catch (err) {
      if (!isNameConflict(err) || attempt >= COPY_ATTEMPTS) throw err;
    }
  }
}
