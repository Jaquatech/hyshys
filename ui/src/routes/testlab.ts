import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { ApiError, badRequest, conflict, inTransaction, notFound, objectBody, parseId } from "../http.js";
import { createRelay, type RelayDeps } from "./relay.js";

// Test lab (db/schema.sql `testlab_cases`, proxy side internal/testlab): saved cases and calls that pass through to
// the proxy's /testlab/* routes on the debug listener. The Authorization value and the HysHys key of a start request
// are forwarded in memory only: never stored, never logged (Fastify's request log holds method and URL only).
const ROUTE_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const TRUTH_TIMEOUT_MS = 30_000;

interface CaseRow {
  id: number;
  name: string;
  route_id: string;
  message: string;
  fields: string;
  id_field: string;
  per_minute: number;
  total: number;
  seed: number;
  created_at: string;
  updated_at: string;
}

export interface CaseFields {
  name: string;
  route_id: string;
  message: unknown;
  fields: unknown[];
  id_field: string;
  per_minute: number;
  total: number;
  seed: number;
}

function validateInt(v: unknown, name: string, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    throw badRequest(`${name} must be a whole number from ${min} to ${max}`);
  }
  return v;
}

// The shape only; the proxy checks paths and generator parameters (preview and start answer 400 for a bad case).
function validateFields(v: unknown): unknown[] {
  const msg = "fields must be a list of objects with a path and a type";
  if (!Array.isArray(v) || v.length > 200) throw badRequest(msg);
  for (const f of v) {
    if (typeof f !== "object" || f === null || Array.isArray(f)) throw badRequest(msg);
    const o = f as Record<string, unknown>;
    if (typeof o.path !== "string" || o.path === "" || typeof o.type !== "string" || o.type === "") {
      throw badRequest(msg);
    }
  }
  return v;
}

function validateMessage(v: unknown): unknown {
  if (typeof v !== "object" || v === null) throw badRequest("message must be a JSON object or array");
  return v;
}

export function readFields(body: Record<string, unknown>, base: CaseFields | null): CaseFields {
  const has = (k: string) => Object.hasOwn(body, k);
  let name = base?.name ?? "";
  if (has("name") || base === null) {
    if (typeof body.name !== "string" || body.name.length < 1 || body.name.length > 80) {
      throw badRequest("name must be 1 to 80 characters");
    }
    name = body.name;
  }
  let routeId = base?.route_id ?? "";
  if (has("route_id") || base === null) {
    if (typeof body.route_id !== "string" || !ROUTE_RE.test(body.route_id)) {
      throw badRequest("route_id must be a relay route id: 1 to 40 characters, a-z, 0-9 or -");
    }
    routeId = body.route_id;
  }
  if (base === null && !has("message")) throw badRequest("message must be a JSON object or array");
  let idField = base?.id_field ?? "";
  if (has("id_field")) {
    if (typeof body.id_field !== "string" || body.id_field.length > 200) {
      throw badRequest("id_field must be a JSON path of at most 200 characters, or empty");
    }
    idField = body.id_field;
  }
  let seed = base?.seed ?? 0;
  if (has("seed")) {
    if (typeof body.seed !== "number" || !Number.isSafeInteger(body.seed)) throw badRequest("seed must be a whole number");
    seed = body.seed;
  }
  return {
    name,
    route_id: routeId,
    message: has("message") ? validateMessage(body.message) : base?.message,
    fields: has("fields") ? validateFields(body.fields) : (base?.fields ?? []),
    id_field: idField,
    per_minute: has("per_minute") ? validateInt(body.per_minute, "per_minute", 1, 600) : (base?.per_minute ?? 60),
    total: has("total") ? validateInt(body.total, "total", 1, 10000) : (base?.total ?? 100),
    seed,
  };
}

const parseJson = (text: string): unknown => JSON.parse(text);

export function registerTestlab(app: FastifyInstance, db: DatabaseSync, deps: RelayDeps): void {
  const relay = createRelay(deps);
  const doFetch = deps.fetch ?? globalThis.fetch;
  const base = deps.debugUrl.replace(/\/+$/, "");

  const list = db.prepare("SELECT * FROM testlab_cases ORDER BY name COLLATE NOCASE, id");
  const findRow = db.prepare("SELECT * FROM testlab_cases WHERE id = ?");
  const findName = db.prepare("SELECT id FROM testlab_cases WHERE name = ?");
  const insert = db.prepare(`INSERT INTO testlab_cases
    (name, route_id, message, fields, id_field, per_minute, total, seed) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const update = db.prepare(`UPDATE testlab_cases SET name = ?, route_id = ?, message = ?, fields = ?, id_field = ?,
    per_minute = ?, total = ?, seed = ?, updated_at = datetime('now') WHERE id = ?`);
  const remove = db.prepare("DELETE FROM testlab_cases WHERE id = ?");

  const view = (r: CaseRow) => ({
    id: r.id,
    name: r.name,
    route_id: r.route_id,
    message: parseJson(r.message),
    fields: parseJson(r.fields),
    id_field: r.id_field,
    per_minute: r.per_minute,
    total: r.total,
    seed: r.seed,
    created_at: r.created_at,
    updated_at: r.updated_at,
  });

  const rowOf = (id: number): CaseRow => {
    const row = findRow.get(id) as unknown as CaseRow | undefined;
    if (!row) throw notFound("case not found");
    return row;
  };

  const fieldsOf = (r: CaseRow): CaseFields => ({
    name: r.name,
    route_id: r.route_id,
    message: parseJson(r.message),
    fields: parseJson(r.fields) as unknown[],
    id_field: r.id_field,
    per_minute: r.per_minute,
    total: r.total,
    seed: r.seed,
  });

  // The proxy's name for a case: route, message, fields, id_field, per_minute, total, seed.
  const proxyCase = (f: CaseFields) => ({
    route: f.route_id,
    message: f.message,
    fields: f.fields,
    ...(f.id_field === "" ? {} : { id_field: f.id_field }),
    per_minute: f.per_minute,
    total: f.total,
    seed: f.seed,
  });

  const params = (f: CaseFields) => [
    f.name,
    f.route_id,
    JSON.stringify(f.message),
    JSON.stringify(f.fields),
    f.id_field,
    f.per_minute,
    f.total,
    f.seed,
  ];

  const checkName = (name: string, selfId: number | null): void => {
    const hit = findName.get(name) as { id: number } | undefined;
    if (hit && hit.id !== selfId) throw conflict("a case with this name already exists");
  };

  app.get("/api/testlab/cases", async () => (list.all() as unknown as CaseRow[]).map(view));

  app.post("/api/testlab/cases", async (req, reply) => {
    const f = readFields(objectBody(req.body), null);
    const id = inTransaction(db, () => {
      checkName(f.name, null);
      return Number(insert.run(...(params(f) as never[])).lastInsertRowid);
    });
    reply.code(201);
    return view(rowOf(id));
  });

  app.put<{ Params: { id: string } }>("/api/testlab/cases/:id", async (req) => {
    const id = parseId(req.params.id);
    const body = objectBody(req.body);
    inTransaction(db, () => {
      const f = readFields(body, fieldsOf(rowOf(id)));
      checkName(f.name, id);
      update.run(...(params(f) as never[]), id);
    });
    return view(rowOf(id));
  });

  app.delete<{ Params: { id: string } }>("/api/testlab/cases/:id", async (req, reply) => {
    if (remove.run(parseId(req.params.id)).changes === 0) throw notFound("case not found");
    return reply.code(204).send();
  });

  // Start: the saved case plus the two optional header values, which only pass through.
  app.post<{ Params: { id: string } }>("/api/testlab/cases/:id/start", async (req, reply) => {
    const id = parseId(req.params.id);
    const body = req.body === undefined || req.body === null ? {} : objectBody(req.body);
    for (const k of ["authorization", "hyshys_key"]) {
      if (Object.hasOwn(body, k) && typeof body[k] !== "string") throw badRequest(`${k} must be a string`);
    }
    const payload: Record<string, unknown> = proxyCase(fieldsOf(rowOf(id)));
    if (typeof body.authorization === "string" && body.authorization !== "") payload.authorization = body.authorization;
    if (typeof body.hyshys_key === "string" && body.hyshys_key !== "") payload.key = body.hyshys_key;
    const res = await relay({ method: "POST", path: "/testlab/start", body: payload });
    return reply.code(res.status).send(res.payload);
  });

  // Preview of a draft (the editor's fields, nothing saved): the first message and its generated values.
  app.post("/api/testlab/preview", async (req, reply) => {
    const body = objectBody(req.body);
    const f = readFields({ name: "preview", ...body }, null);
    const res = await relay({ method: "POST", path: "/testlab/preview", body: proxyCase(f) });
    return reply.code(res.status).send(res.payload);
  });

  app.post("/api/testlab/stop", async (_req, reply) => {
    const res = await relay({ method: "POST", path: "/testlab/stop", body: {} });
    return reply.code(res.status).send(res.payload);
  });

  app.get("/api/testlab/status", async (_req, reply) => {
    const res = await relay({ method: "GET", path: "/testlab/status" });
    return reply.code(res.status).send(res.payload);
  });

  app.get("/api/testlab/generators", async (_req, reply) => {
    const res = await relay({ method: "GET", path: "/testlab/generators" });
    return reply.code(res.status).send(res.payload);
  });

  // The truth file is CSV, so it is not relayed as JSON.
  app.get("/api/testlab/truth", async (_req, reply) => {
    let status: number;
    let type: string;
    let text: string;
    try {
      const res = await doFetch(`${base}/testlab/truth`, { signal: AbortSignal.timeout(TRUTH_TIMEOUT_MS) });
      status = res.status;
      type = res.headers.get("content-type") ?? "text/plain; charset=utf-8";
      text = await res.text();
    } catch {
      throw new ApiError(502, "proxy not reachable");
    }
    reply.code(status).header("content-type", type);
    if (status === 200) reply.header("content-disposition", 'attachment; filename="testlab-truth.csv"');
    return reply.send(text);
  });
}
