import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { badRequest, notFound, objectBody, parseId } from "../http.js";

interface RuleRow {
  id: number;
  name: string;
  kind: string;
  pattern: string;
  label: string;
  enabled: number;
}

const LABEL_RE = /^[A-Z][A-Z0-9_]{0,23}$/;
const UNSUPPORTED = "pattern uses syntax the proxy engine does not support";
const EDITABLE = ["name", "pattern", "label", "enabled"];

const toRule = (r: RuleRow) => ({
  id: r.id,
  name: r.name,
  kind: r.kind,
  pattern: r.pattern,
  label: r.label,
  enabled: r.enabled !== 0,
});

export function validateName(v: unknown): string {
  if (typeof v !== "string" || v.length < 1 || v.length > 80) {
    throw badRequest("name must be 1 to 80 characters");
  }
  return v;
}

export function validateLabel(v: unknown): string {
  if (typeof v !== "string" || !LABEL_RE.test(v)) {
    throw badRequest("label must start with A-Z and use only A-Z, 0-9, _ (max 24 characters)");
  }
  return v;
}

export function validateEnabled(v: unknown): boolean {
  if (typeof v !== "boolean") throw badRequest("enabled must be true or false");
  return v;
}

// The proxy uses Go's RE2 engine, which rejects lookaround and back-references.
// Scans the pattern so that escaped characters such as `\(` are not misread.
export function usesUnsupportedSyntax(pattern: string): boolean {
  let inClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "\\") {
      const next = pattern[i + 1];
      if (next !== undefined && next >= "1" && next <= "9") return true; // back-reference
      if (next === "k" && pattern[i + 2] === "<") return true; // named back-reference
      i++; // skip the escaped character
      continue;
    }
    if (inClass) {
      if (c === "]") inClass = false;
      continue;
    }
    if (c === "[") {
      inClass = true;
      continue;
    }
    if (c === "(" && pattern[i + 1] === "?") {
      const rest = pattern.slice(i + 2, i + 4);
      if (rest.startsWith("=") || rest.startsWith("!") || rest.startsWith("<=") || rest.startsWith("<!")) {
        return true; // lookahead / lookbehind
      }
      if (rest.startsWith("P=")) return true; // named back-reference (Python style)
    }
  }
  return false;
}

export function validatePattern(kind: string, v: unknown): string {
  const max = kind === "keyword" ? 200 : 500;
  if (typeof v !== "string" || v.length < 1 || v.length > max) {
    throw badRequest(`pattern must be 1 to ${max} characters`);
  }
  if (kind === "regex") {
    try {
      new RegExp(v);
    } catch {
      throw badRequest("pattern is not a valid regular expression");
    }
    if (usesUnsupportedSyntax(v)) throw badRequest(UNSUPPORTED);
  }
  return v;
}

export function registerRules(app: FastifyInstance, db: DatabaseSync): void {
  const list = db.prepare("SELECT id, name, kind, pattern, label, enabled FROM rules ORDER BY id");
  const find = db.prepare("SELECT id, name, kind, pattern, label, enabled FROM rules WHERE id = ?");
  const insert = db.prepare("INSERT INTO rules (name, kind, pattern, label, enabled) VALUES (?, ?, ?, ?, ?)");
  const update = db.prepare(
    "UPDATE rules SET name = COALESCE(?, name), pattern = COALESCE(?, pattern), " +
      "label = COALESCE(?, label), enabled = COALESCE(?, enabled) WHERE id = ?",
  );
  const remove = db.prepare("DELETE FROM rules WHERE id = ?");

  const get = (id: number): RuleRow => {
    const row = find.get(id) as unknown as RuleRow | undefined;
    if (!row) throw notFound("rule not found");
    return row;
  };

  app.get("/api/rules", async () => (list.all() as unknown as RuleRow[]).map(toRule));

  app.post("/api/rules", async (req, reply) => {
    const body = objectBody(req.body);
    if (body.kind !== "regex" && body.kind !== "keyword") {
      throw badRequest("kind must be regex or keyword");
    }
    const name = validateName(body.name);
    const label = validateLabel(body.label);
    const pattern = validatePattern(body.kind, body.pattern);
    const enabled = body.enabled === undefined ? true : validateEnabled(body.enabled);
    const result = insert.run(name, body.kind, pattern, label, enabled ? 1 : 0);
    reply.code(201);
    return toRule(get(Number(result.lastInsertRowid)));
  });

  app.put<{ Params: { id: string } }>("/api/rules/:id", async (req) => {
    const id = parseId(req.params.id);
    const body = objectBody(req.body);
    const fields = Object.keys(body);
    if (fields.length === 0) throw badRequest("body must set at least one field");
    for (const field of fields) {
      if (!EDITABLE.includes(field)) throw badRequest(`field ${field} cannot be changed`);
    }

    const row = get(id);
    if (row.kind === "builtin" && fields.some((f) => f !== "enabled")) {
      throw badRequest("built-in rules can only be enabled or disabled");
    }

    const name = Object.hasOwn(body, "name") ? validateName(body.name) : null;
    const pattern = Object.hasOwn(body, "pattern") ? validatePattern(row.kind, body.pattern) : null;
    const label = Object.hasOwn(body, "label") ? validateLabel(body.label) : null;
    const enabled = Object.hasOwn(body, "enabled") ? (validateEnabled(body.enabled) ? 1 : 0) : null;

    update.run(name, pattern, label, enabled, id);
    return toRule(get(id));
  });

  app.delete<{ Params: { id: string } }>("/api/rules/:id", async (req, reply) => {
    const id = parseId(req.params.id);
    const row = get(id);
    if (row.kind === "builtin") throw badRequest("built-in rules can only be disabled");
    remove.run(id);
    return reply.code(204).send();
  });
}
