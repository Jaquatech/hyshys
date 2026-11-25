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

// ---- The matrix: every set's draft in one place --------------------------------------------------------------------
// Edits to all sets are collected in `Drafts` (key to draft) and saved together. A key is setKey(set) for a saved set
// and "new-<n>" for a column added with "New rule set". A set without an entry has no edits.

export type Drafts = Record<string, Draft>;

const NEW_PREFIX = "new-";

export const newKey = (n: number): string => `${NEW_PREFIX}${n}`;
export const isNewKey = (key: string): boolean => key.startsWith(NEW_PREFIX);

// One column of the matrix: the saved set (null for a new column), its key and its working copy.
export interface Column {
  key: string;
  base: RuleSet | null;
  draft: Draft;
}

// Saved sets (default first) with their drafts, then the new columns in the order they were added.
export function buildColumns(sets: readonly RuleSet[], drafts: Drafts, newKeys: readonly string[]): Column[] {
  const saved = orderSets(sets).map((base) => {
    const key = setKey(base);
    return { key, base, draft: drafts[key] ?? draftFromSet(base) };
  });
  const added = newKeys.map((key) => ({ key, base: null, draft: drafts[key] ?? EMPTY_DRAFT }));
  return [...saved, ...added];
}

function updateColumn(columns: readonly Column[], drafts: Drafts, key: string, change: (d: Draft) => Draft): Drafts {
  const column = columns.find((c) => c.key === key);
  return column === undefined ? drafts : { ...drafts, [key]: change(column.draft) };
}

// Ticks or unticks a rule in one set. The default set always has every rule, so it never changes.
export function toggleRule(columns: readonly Column[], drafts: Drafts, key: string, ruleId: number): Drafts {
  const column = columns.find((c) => c.key === key);
  if (column === undefined || (column.base !== null && isDefault(column.base))) return drafts;
  return updateColumn(columns, drafts, key, (d) => ({
    ...d,
    ruleIds: d.ruleIds.includes(ruleId) ? d.ruleIds.filter((r) => r !== ruleId) : [...d.ruleIds, ruleId],
  }));
}

export function renameSet(columns: readonly Column[], drafts: Drafts, key: string, name: string): Drafts {
  return updateColumn(columns, drafts, key, (d) => ({ ...d, name }));
}

// A client has one set: adding it to a column takes it out of every other column's draft.
export function assignClient(columns: readonly Column[], drafts: Drafts, key: string, raw: string): Drafts {
  const name = raw.trim();
  if (clientError(name) !== null) return drafts;
  let next = drafts;
  for (const column of columns) {
    if (column.key === key) {
      next = { ...next, [key]: { ...column.draft, clients: addClient(column.draft.clients, name) } };
    } else if (column.draft.clients.includes(name)) {
      next = { ...next, [column.key]: { ...column.draft, clients: column.draft.clients.filter((c) => c !== name) } };
    }
  }
  return next;
}

export function unassignClient(columns: readonly Column[], drafts: Drafts, key: string, client: string): Drafts {
  return updateColumn(columns, drafts, key, (d) => ({ ...d, clients: d.clients.filter((c) => c !== client) }));
}

// Removes a column added with "New rule set". Its draft goes, and each client it held goes back to the saved set it
// came from (assignClient only moved it in the draft, so nothing else has to be undone).
export function removeNew(columns: readonly Column[], drafts: Drafts, key: string): Drafts {
  const { [key]: _gone, ...rest } = drafts;
  const column = columns.find((c) => c.key === key);
  if (column === undefined) return rest;
  let next: Drafts = rest;
  for (const client of column.draft.clients) {
    const home = columns.find((c) => c.base !== null && c.base.clients.includes(client));
    if (home === undefined) continue;
    const current = next[home.key] ?? home.draft;
    next = { ...next, [home.key]: { ...current, clients: addClient(current.clients, client) } };
  }
  return next;
}

function diffCount<T extends string | number>(a: readonly T[], b: readonly T[]): number {
  return a.filter((x) => !b.includes(x)).length + b.filter((x) => !a.includes(x)).length;
}

// Number of single edits in one column: a ticked or unticked rule, an added or removed client, a rename.
// A new column counts as one change (the set itself).
export function columnChanges(column: Column): number {
  const { base, draft } = column;
  if (base === null) return 1;
  const clients = diffCount(draft.clients, base.clients);
  if (isDefault(base)) return clients;
  return clients + diffCount(draft.ruleIds, base.rule_ids) + (draft.name !== base.name ? 1 : 0);
}

export function countChanges(columns: readonly Column[]): number {
  return columns.reduce((sum, c) => sum + columnChanges(c), 0);
}

// One request of a save. `id` is null for a set that does not exist yet (POST), else PUT /rule-sets/:id.
export interface SaveStep {
  key: string;
  id: number | null;
  name: string;
  body: RuleSetWrite;
}

// The requests a save sends: only columns that changed, updates before creates. A default row without an id
// (an older database) cannot be addressed, so it is left out.
export function savePlan(columns: readonly Column[]): SaveStep[] {
  const steps: SaveStep[] = [];
  for (const { key, base, draft } of columns) {
    if (base !== null && (base.id === null || !isDirty(draft, base))) continue;
    steps.push({ key, id: base?.id ?? null, name: draft.name, body: buildBody(draft, base) });
  }
  return [...steps.filter((s) => s.id !== null), ...steps.filter((s) => s.id === null)];
}

// The first reason the plan cannot be saved (a bad or repeated name), or null.
export function planProblem(columns: readonly Column[]): string | null {
  const seen = new Set<string>([DEFAULT_SET]);
  for (const column of columns) {
    if (column.base !== null && isDefault(column.base)) continue;
    const name = column.draft.name.trim();
    if (name === "") return "Give the new rule set a name.";
    const problem = nameError(column.draft.name);
    if (problem !== null) return problem;
    if (seen.has(name.toLowerCase())) return `There is already a rule set named ${name}.`;
    seen.add(name.toLowerCase());
  }
  return null;
}

// The save bar's count: "1 change", "3 changes".
export function changesLabel(count: number): string {
  return count === 1 ? "1 change" : `${count} changes`;
}
