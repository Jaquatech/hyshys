// Pure helpers for the Rule sets page: names and client checks (same rules as the server), the editor's
// draft, unsaved-change checks, the request body and the wording of notices. No React here.
import type { KnownClient, MovedClient, RuleSet, RuleSetWrite } from "@/lib/api-rule-sets";

export const DEFAULT_SET = "default";

// Mirrors ui/src/routes/rule-sets.ts. The server has the final say; these checks only give quick feedback.
const NAME_PATTERN = /^[A-Za-z0-9._-](?:[A-Za-z0-9 ._-]{0,62}[A-Za-z0-9._-])?$/;
const CLIENT_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

export const NAME_HINT = "1 to 64 characters: letters, digits, space, . _ or -";
export const CLIENT_HINT = "1 to 64 characters: a-z A-Z 0-9 . _ -";

export function isDefault(set: Pick<RuleSet, "name">): boolean {
  return set.name === DEFAULT_SET;
}

// Default first, then by name, as the API lists them.
export function orderSets(sets: readonly RuleSet[]): RuleSet[] {
  return [...sets].sort((a, b) => Number(isDefault(b)) - Number(isDefault(a)) || a.name.localeCompare(b.name));
}

// The value used in ?set=<key>. A default row without an id (older database) is addressed as "default".
export function setKey(set: Pick<RuleSet, "id" | "name">): string {
  return set.id === null ? DEFAULT_SET : String(set.id);
}

// Error text for a set name, or null when it is acceptable.
export function nameError(name: string): string | null {
  if (!NAME_PATTERN.test(name)) return `Name must be ${NAME_HINT}.`;
  if (name.toLowerCase() === DEFAULT_SET) return "The name default is reserved.";
  return null;
}

// Error text for a client name, or null when it is acceptable.
export function clientError(name: string): string | null {
  return CLIENT_PATTERN.test(name) ? null : `Client names are ${CLIENT_HINT}.`;
}

// The editor's working copy of a set. For a new set `name` starts empty and there are no rules or clients.
export interface Draft {
  name: string;
  ruleIds: number[];
  clients: string[];
}

export function draftFromSet(set: RuleSet): Draft {
  return { name: set.name, ruleIds: [...set.rule_ids].sort((a, b) => a - b), clients: [...set.clients].sort() };
}

export const EMPTY_DRAFT: Draft = { name: "", ruleIds: [], clients: [] };

function sameItems<T extends string | number>(a: readonly T[], b: readonly T[]): boolean {
  if (a.length !== b.length) return false;
  const sortedA = [...a].sort();
  const sortedB = [...b].sort();
  return sortedA.every((item, i) => item === sortedB[i]);
}

// True when the draft differs from the saved set. For a new set (base null) it is dirty once it has a name.
export function isDirty(draft: Draft, base: RuleSet | null): boolean {
  if (base === null) return draft.name.trim() !== "" || draft.clients.length > 0 || draft.ruleIds.length > 0;
  if (isDefault(base)) return !sameItems(draft.clients, base.clients);
  return (
    draft.name !== base.name ||
    !sameItems(draft.ruleIds, base.rule_ids) ||
    !sameItems(draft.clients, base.clients)
  );
}

// The request body. The default set accepts only its clients; every other set sends name, rules and clients.
export function buildBody(draft: Draft, base: RuleSet | null): RuleSetWrite {
  const clients = [...draft.clients].sort();
  if (base !== null && isDefault(base)) return { clients };
  return { name: draft.name, rule_ids: [...draft.ruleIds].sort((a, b) => a - b), clients };
}

// Adds a client to the draft when it is valid and not already there. Returns the same list otherwise.
export function addClient(clients: readonly string[], raw: string): string[] {
  const name = raw.trim();
  if (name === "" || clientError(name) !== null || clients.includes(name)) return [...clients];
  return [...clients, name].sort();
}

// Names the proxy has seen or that are assigned, minus the ones already in the draft.
export function suggestions(known: readonly KnownClient[], clients: readonly string[]): string[] {
  return known.map((c) => c.name).filter((name) => !clients.includes(name));
}

// "3 rules", "every rule", "1 client", "2 clients".
export function rulesLabel(set: RuleSet): string {
  if (set.all_rules) return "every rule";
  return set.rule_ids.length === 1 ? "1 rule" : `${set.rule_ids.length} rules`;
}

export function clientsLabel(count: number): string {
  return count === 1 ? "1 client" : `${count} clients`;
}

// The name of the set a client is on, "default" when it has no assignment.
export function setNameOf(client: KnownClient, sets: readonly RuleSet[]): string {
  if (client.rule_set_id === null) return DEFAULT_SET;
  return sets.find((s) => s.id === client.rule_set_id)?.name ?? DEFAULT_SET;
}

// Notice after a save that moved clients: "agentdesk moved from Support." (one line per save).
export function movedNotice(moved: readonly MovedClient[], target: string): string | null {
  if (moved.length === 0) return null;
  const parts = moved.map((m) => `${m.client} (from ${m.from})`);
  return `Moved to ${target}: ${parts.join(", ")}.`;
}

// Text for the delete dialog: which clients fall back to default.
export function deleteDescription(set: RuleSet): string {
  if (set.clients.length === 0) {
    return `"${set.name}" will be deleted. No client is assigned to it. This cannot be undone.`;
  }
  return `"${set.name}" will be deleted. ${set.clients.join(", ")} will fall back to default. This cannot be undone.`;
}
