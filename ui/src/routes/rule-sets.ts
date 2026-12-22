import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { badRequest, inTransaction, notFound, objectBody, parseId } from "../http.js";
import { hasPackColumns } from "../pack-columns.js";

// Rule sets decide which rules a client's prompts are cleaned with (see db/schema.sql). The set named
// `default` holds every rule and is the fallback for clients without an assignment. Assigning a client to
// `default` from here just removes its assignment, because unassigned means default.
const DEFAULT = "default";
const NAME_RE = /^[A-Za-z0-9._-](?:[A-Za-z0-9 ._-]{0,62}[A-Za-z0-9._-])?$/;
const CLIENT_RE = /^[A-Za-z0-9._-]{1,64}$/;

interface SetRow {
  id: number;
  name: string;
  all_rules: number;
  mode?: string;
  created_at: string;
}

interface Moved {
  client: string;
  from: string;
}

export interface RuleSetView {
  id: number | null; // null only when the database has no default row (older proxy); it is never created here
  name: string;
  all_rules: boolean;
  sensitivity: "strict" | "balanced" | "quiet";
  label_mode: "" | "category" | "specific";
  mode: "enforce" | "shadow";
  allowlist: string[];
  rule_ids: number[];
  clients: string[];
  created_at: string | null;
}

const VALID_SENSITIVITY = new Set(["strict", "balanced", "quiet"]);
const VALID_LABEL_MODE = new Set(["", "category", "specific"]);
const VALID_MODE = new Set(["enforce", "shadow"]);

export function validateRuleSetMode(v: unknown): "enforce" | "shadow" {
  if (typeof v !== "string" || !VALID_MODE.has(v)) {
    throw badRequest("mode must be enforce or shadow");
  }
  return v as "enforce" | "shadow";
}

export function validateSensitivity(v: unknown): "strict" | "balanced" | "quiet" {
  if (typeof v !== "string" || !VALID_SENSITIVITY.has(v)) {
    throw badRequest("sensitivity must be strict, balanced or quiet");
  }
  return v as "strict" | "balanced" | "quiet";
}

export function validateLabelMode(v: unknown): "" | "category" | "specific" {
  if (typeof v !== "string" || !VALID_LABEL_MODE.has(v)) {
    throw badRequest("label_mode must be empty, category or specific");
  }
  return v as "" | "category" | "specific";
}

export function validateAllowlistEntries(v: unknown): string[] {
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) {
    throw badRequest("allowlist must be a list of strings");
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of v as string[]) {
    const s = raw.trim();
    if (s === "" || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

const hasTable = (db: DatabaseSync, name: string): boolean =>
  db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;

const hasCol = (db: DatabaseSync, table: string, col: string): boolean =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as unknown as { name: string }[]).some((c) => c.name === col);

export function validateSetName(v: unknown): string {
  if (typeof v !== "string" || !NAME_RE.test(v)) {
    throw badRequest("name must be 1 to 64 characters: letters, digits, space, . _ or -");
  }
  if (v.toLowerCase() === DEFAULT) throw badRequest("the name default is reserved");
  return v;
}

export function validateClients(v: unknown): string[] {
  if (!Array.isArray(v) || v.some((c) => typeof c !== "string" || !CLIENT_RE.test(c))) {
    throw badRequest("clients must be a list of names: 1 to 64 of a-z A-Z 0-9 . _ -");
  }
  return [...new Set(v as string[])];
}

export function validateRuleIds(v: unknown): number[] {
  if (!Array.isArray(v) || v.some((id) => typeof id !== "number" || !Number.isSafeInteger(id) || id < 1)) {
    throw badRequest("rule_ids must be a list of whole numbers");
  }
  return [...new Set(v as number[])];
}

export function registerRuleSets(app: FastifyInstance, db: DatabaseSync): void {
  const withSens = hasCol(db, "rule_sets", "sensitivity");
  const withLabelMode = hasCol(db, "rule_sets", "label_mode");
  const withMode = hasCol(db, "rule_sets", "mode");
  const withAllowlist = hasTable(db, "rule_set_allowlist");
  const setCols = `id, name, all_rules, ${withSens ? "sensitivity" : "'balanced' AS sensitivity"}, ${withLabelMode ? "label_mode" : "'' AS label_mode"}, ${withMode ? "mode" : "'enforce' AS mode"}, created_at`;
  const sets = db.prepare(
    `SELECT ${setCols} FROM rule_sets ORDER BY (name = 'default') DESC, name COLLATE NOCASE`,
  );
  const findSet = db.prepare(`SELECT ${setCols} FROM rule_sets WHERE id = ?`);
  const nameTaken = db.prepare("SELECT 1 FROM rule_sets WHERE lower(name) = lower(?) AND id <> ?");
  const insertSet = db.prepare("INSERT INTO rule_sets (name, all_rules) VALUES (?, 0)");
  const renameSet = db.prepare("UPDATE rule_sets SET name = ? WHERE id = ?");
  const deleteSet = db.prepare("DELETE FROM rule_sets WHERE id = ?");

  const memberRows = db.prepare("SELECT rule_set_id, rule_id FROM rule_set_rules ORDER BY rule_id");
  const clearMembers = db.prepare("DELETE FROM rule_set_rules WHERE rule_set_id = ?");
  const addMember = db.prepare("INSERT INTO rule_set_rules (rule_set_id, rule_id) VALUES (?, ?)");
  const knownRuleIds = db.prepare("SELECT id FROM rules");

  const clientRows = db.prepare("SELECT client, rule_set_id FROM client_rule_sets ORDER BY client");
  const ownerOf = db.prepare(
    "SELECT c.rule_set_id AS id, s.name FROM client_rule_sets c JOIN rule_sets s ON s.id = c.rule_set_id WHERE c.client = ?",
  );
  const clearClientsOf = db.prepare("DELETE FROM client_rule_sets WHERE rule_set_id = ?");
  const unassign = db.prepare("DELETE FROM client_rule_sets WHERE client = ?");
  const assign = db.prepare("INSERT INTO client_rule_sets (client, rule_set_id) VALUES (?, ?)");

  const clientNames = db.prepare(`
    WITH seen AS (
      SELECT client, ts FROM events WHERE client IS NOT NULL AND client <> ''
      UNION ALL
      SELECT client, ts FROM debug_events WHERE client IS NOT NULL AND client <> ''
    ), last AS (
      SELECT client, MAX(ts) AS last_seen FROM seen GROUP BY client
    ), names AS (
      SELECT client FROM last UNION SELECT client FROM client_rule_sets
    )
    SELECT n.client AS name, c.rule_set_id, l.last_seen
    FROM names n
    LEFT JOIN client_rule_sets c ON c.client = n.client
    LEFT JOIN last l ON l.client = n.client
    ORDER BY n.client
    LIMIT 200`);

  // All sets with their members and clients, default first. A missing default row is synthesized.
  const views = (): RuleSetView[] => {
    const members = new Map<number, number[]>();
    for (const r of memberRows.all() as { rule_set_id: number; rule_id: number }[]) {
      members.set(r.rule_set_id, [...(members.get(r.rule_set_id) ?? []), r.rule_id]);
    }
    const clients = new Map<number, string[]>();
    for (const r of clientRows.all() as { client: string; rule_set_id: number }[]) {
      clients.set(r.rule_set_id, [...(clients.get(r.rule_set_id) ?? []), r.client]);
    }
    const allows = new Map<number, string[]>();
    if (withAllowlist) {
      for (const r of db
        .prepare("SELECT rule_set_id, entry FROM rule_set_allowlist ORDER BY rule_set_id, entry")
        .all() as { rule_set_id: number; entry: string }[]) {
        allows.set(r.rule_set_id, [...(allows.get(r.rule_set_id) ?? []), r.entry]);
      }
    }
    const out = (sets.all() as unknown as (SetRow & { sensitivity?: string; label_mode?: string; mode?: string })[]).map(
      (row): RuleSetView => ({
        id: row.id,
        name: row.name,
        all_rules: row.all_rules !== 0,
        sensitivity: (VALID_SENSITIVITY.has(row.sensitivity ?? "") ? row.sensitivity : "balanced") as
          | "strict"
          | "balanced"
          | "quiet",
        label_mode: (VALID_LABEL_MODE.has(row.label_mode ?? "") ? row.label_mode : "") as
          | ""
          | "category"
          | "specific",
        mode: row.mode === "shadow" ? "shadow" : "enforce",
        allowlist: allows.get(row.id) ?? [],
        rule_ids: row.all_rules !== 0 ? [] : (members.get(row.id) ?? []),
        clients: clients.get(row.id) ?? [],
        created_at: row.created_at,
      }),
    );
    if (!out.some((v) => v.name === DEFAULT)) {
      out.unshift({
        id: null,
        name: DEFAULT,
        all_rules: true,
        sensitivity: "balanced",
        label_mode: "",
        mode: "enforce",
        allowlist: [],
        rule_ids: [],
        clients: [],
        created_at: null,
      });
    }
    return out;
  };

  const viewOf = (id: number): RuleSetView => {
    const view = views().find((v) => v.id === id);
    if (!view) throw notFound("rule set not found");
    return view;
  };

  const get = (id: number): SetRow => {
    const row = findSet.get(id) as unknown as SetRow | undefined;
    if (!row) throw notFound("rule set not found");
    return row;
  };

  // Every rule id must exist. Runs inside the write transaction.
  const checkRuleIds = (ids: number[]): void => {
    const known = new Set((knownRuleIds.all() as { id: number }[]).map((r) => r.id));
    const unknown = ids.filter((id) => !known.has(id));
    if (unknown.length > 0) throw badRequest(`unknown rule ids: ${unknown.join(", ")}`);
  };

  // A retired pack rule (its spec is gone from every pack) cannot be added to a set. One that is already a member
  // may stay, so a set holding it can still be saved. `setId` is null for a new set.
  const checkNotRetired = (ids: number[], setId: number | null): void => {
    if (!hasPackColumns(db)) return;
    const retired = new Set(
      (db.prepare("SELECT id FROM rules WHERE retired = 1").all() as { id: number }[]).map((r) => r.id),
    );
    const current = new Set(
      setId === null
        ? []
        : (db.prepare("SELECT rule_id FROM rule_set_rules WHERE rule_set_id = ?").all(setId) as { rule_id: number }[]).map(
            (r) => r.rule_id,
          ),
    );
    const bad = ids.filter((id) => retired.has(id) && !current.has(id));
    if (bad.length > 0) throw badRequest(`retired rules cannot be added to a rule set: ${bad.join(", ")}`);
  };

  const checkName = (name: string, id: number): void => {
    if (nameTaken.get(name, id)) throw badRequest("a rule set with this name already exists");
  };

  // Replaces the members of a set (non-default only).
  const setMembers = (id: number, ruleIds: number[]): void => {
    clearMembers.run(id);
    for (const ruleId of ruleIds) addMember.run(id, ruleId);
  };

  // Replaces the clients of a set. Returns the clients that came from another set. For the default set
  // every listed client is unassigned instead, so it falls back to default.
  const setClients = (id: number, isDefault: boolean, clients: string[]): Moved[] => {
    const moved: Moved[] = [];
    for (const client of clients) {
      const owner = ownerOf.get(client) as unknown as { id: number; name: string } | undefined;
      if (owner && owner.id !== id) moved.push({ client, from: owner.name });
    }
    clearClientsOf.run(id);
    for (const client of clients) {
      unassign.run(client);
      if (!isDefault) assign.run(client, id);
    }
    return moved;
  };

  app.get("/api/rule-sets", async () => views());

  app.get("/api/clients", async () =>
    (clientNames.all() as { name: string; rule_set_id: number | null; last_seen: string | null }[]).map((r) => ({
      name: r.name,
      rule_set_id: r.rule_set_id ?? null,
      last_seen: r.last_seen ?? null,
    })),
  );

  const setAllowlist = (id: number, entries: string[]): void => {
    if (!withAllowlist) return;
    db.prepare("DELETE FROM rule_set_allowlist WHERE rule_set_id = ?").run(id);
    const ins = db.prepare("INSERT INTO rule_set_allowlist (rule_set_id, entry) VALUES (?, ?)");
    for (const e of entries) ins.run(id, e);
  };

  app.post("/api/rule-sets", async (req, reply) => {
    const body = objectBody(req.body);
    const name = validateSetName(body.name);
    const ruleIds = body.rule_ids === undefined ? [] : validateRuleIds(body.rule_ids);
    const clients = body.clients === undefined ? [] : validateClients(body.clients);
    const sensitivity = body.sensitivity === undefined ? "balanced" : validateSensitivity(body.sensitivity);
    const labelMode = body.label_mode === undefined ? "" : validateLabelMode(body.label_mode);
    const mode = body.mode === undefined ? "enforce" : validateRuleSetMode(body.mode);
    const allowlist = body.allowlist === undefined ? [] : validateAllowlistEntries(body.allowlist);

    const { id, moved } = inTransaction(db, () => {
      checkName(name, -1);
      checkRuleIds(ruleIds);
      checkNotRetired(ruleIds, null);
      const created = Number(insertSet.run(name).lastInsertRowid);
      if (withSens) db.prepare("UPDATE rule_sets SET sensitivity = ? WHERE id = ?").run(sensitivity, created);
      if (withLabelMode) db.prepare("UPDATE rule_sets SET label_mode = ? WHERE id = ?").run(labelMode, created);
      if (withMode) db.prepare("UPDATE rule_sets SET mode = ? WHERE id = ?").run(mode, created);
      if (mode === "shadow" && hasTable(db, "audit_log")) {
        db.prepare("INSERT INTO audit_log (user, action, object, detail) VALUES (?, ?, ?, ?)").run(
          req.user?.username ?? "",
          "rule_set.shadow",
          name,
          `rule_set_id=${created} mode=shadow`,
        );
      }
      setAllowlist(created, allowlist);
      setMembers(created, ruleIds);
      return { id: created, moved: setClients(created, false, clients) };
    });
    reply.code(201);
    return { ...viewOf(id), moved };
  });

  app.put<{ Params: { id: string } }>("/api/rule-sets/:id", async (req) => {
    const id = parseId(req.params.id);
    const body = objectBody(req.body);
    const row = get(id);
    const isDefault = row.name === DEFAULT;

    if (isDefault) {
      if (Object.hasOwn(body, "name") && body.name !== DEFAULT) {
        throw badRequest("the default rule set cannot be renamed");
      }
      if (Object.hasOwn(body, "rule_ids")) {
        throw badRequest("the default rule set contains every rule; only its clients can be changed");
      }
    }
    const name = isDefault ? DEFAULT : validateSetName(body.name);
    const ruleIds = isDefault || body.rule_ids === undefined ? [] : validateRuleIds(body.rule_ids);
    const clients = body.clients === undefined ? [] : validateClients(body.clients);
    const hasSens = Object.hasOwn(body, "sensitivity");
    const hasLabel = Object.hasOwn(body, "label_mode");
    const hasMode = Object.hasOwn(body, "mode");
    const hasAllow = Object.hasOwn(body, "allowlist");
    const sensitivity = hasSens ? validateSensitivity(body.sensitivity) : undefined;
    const labelMode = hasLabel ? validateLabelMode(body.label_mode) : undefined;
    const nextMode = hasMode ? validateRuleSetMode(body.mode) : undefined;
    const curMode: "enforce" | "shadow" = row.mode === "shadow" ? "shadow" : "enforce";
    if (nextMode === "enforce" && curMode === "shadow" && body.confirm !== true) {
      throw badRequest("turning a rule set from shadow to enforce requires confirm: true");
    }
    const allowlist = hasAllow ? validateAllowlistEntries(body.allowlist) : undefined;

    const moved = inTransaction(db, () => {
      if (!isDefault) {
        checkName(name, id);
        checkRuleIds(ruleIds);
        checkNotRetired(ruleIds, id);
        renameSet.run(name, id);
        setMembers(id, ruleIds);
      }
      if (withSens && sensitivity !== undefined) {
        db.prepare("UPDATE rule_sets SET sensitivity = ? WHERE id = ?").run(sensitivity, id);
      }
      if (withLabelMode && labelMode !== undefined) {
        db.prepare("UPDATE rule_sets SET label_mode = ? WHERE id = ?").run(labelMode, id);
      }
      if (withMode && nextMode !== undefined) {
        db.prepare("UPDATE rule_sets SET mode = ? WHERE id = ?").run(nextMode, id);
      }
      if (nextMode !== undefined && nextMode !== curMode && hasTable(db, "audit_log")) {
        const action = nextMode === "enforce" ? "rule_set.enforce" : "rule_set.shadow";
        db.prepare("INSERT INTO audit_log (user, action, object, detail) VALUES (?, ?, ?, ?)").run(
          req.user?.username ?? "",
          action,
          name,
          `rule_set_id=${id} mode=${curMode}->${nextMode}`,
        );
      }
      if (allowlist !== undefined) setAllowlist(id, allowlist);
      if (hasTable(db, "profiles")) {
        db.prepare("UPDATE profiles SET modified = 1, updated_at = datetime('now') WHERE applied_rule_set_id = ?").run(
          id,
        );
      }
      return setClients(id, isDefault, clients);
    });
    return { ...viewOf(id), moved };
  });

  app.delete<{ Params: { id: string } }>("/api/rule-sets/:id", async (req, reply) => {
    const id = parseId(req.params.id);
    const row = get(id);
    if (row.name === DEFAULT) throw badRequest("the default rule set cannot be deleted");
    inTransaction(db, () => {
      // relay routes and model routes have no foreign key on rule_set_id: they fall back to default / caller's set
      db.prepare("UPDATE relay_routes SET rule_set_id = NULL WHERE rule_set_id = ?").run(id);
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'model_routes'").get()) {
        db.prepare("UPDATE model_routes SET rule_set_id = NULL WHERE rule_set_id = ?").run(id);
      }
      deleteSet.run(id); // memberships and client assignments cascade; those clients fall back to default
    });
    return reply.code(204).send();
  });
}
