import { api } from "@/lib/api";

// Rule sets and client assignments (ui/src/routes/rule-sets.ts). Kept apart from api.ts and types.ts,
// like api-rules.ts, so the other pages are not touched.

// A rule set. `id` is null only when the database has no default row (an older proxy); such a set is
// read-only and cannot be addressed by id. `rule_ids` is empty for sets with all_rules.
export interface RuleSet {
  id: number | null;
  name: string;
  all_rules: boolean;
  sensitivity?: "strict" | "balanced" | "quiet";
  label_mode?: "" | "category" | "specific";
  mode?: "enforce" | "shadow";
  allowlist?: string[];
  rule_ids: number[];
  clients: string[];
  created_at: string | null;
}

// A client moved from another set by a save. `from` is that set's name.
export interface MovedClient {
  client: string;
  from: string;
}

export interface RuleSetWrite {
  name?: string;
  rule_ids?: number[];
  clients: string[];
  sensitivity?: "strict" | "balanced" | "quiet";
  label_mode?: "" | "category" | "specific";
  mode?: "enforce" | "shadow";
  confirm?: boolean;
  allowlist?: string[];
}

export type RuleSetSaved = RuleSet & { moved: MovedClient[] };

// A client seen by the proxy or assigned to a set. `rule_set_id` null means it uses default.
export interface KnownClient {
  name: string;
  rule_set_id: number | null;
  last_seen: string | null;
}

export const listRuleSets = () => api<RuleSet[]>("GET", "/rule-sets");
export const listKnownClients = () => api<KnownClient[]>("GET", "/clients");
export const createRuleSet = (body: RuleSetWrite) => api<RuleSetSaved>("POST", "/rule-sets", body);
export const updateRuleSet = (id: number, body: RuleSetWrite) =>
  api<RuleSetSaved>("PUT", `/rule-sets/${id}`, body);
export const deleteRuleSet = (id: number) => api<void>("DELETE", `/rule-sets/${id}`);
