// Shared HTTP helpers: error type, id and paging parsing, query filters, page shape.
import type { DatabaseSync, SQLInputValue } from "node:sqlite";

export class ApiError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export const badRequest = (message: string): ApiError => new ApiError(400, message);
export const notFound = (message: string): ApiError => new ApiError(404, message);
export const conflict = (message: string): ApiError => new ApiError(409, message);

const DIGITS = /^\d+$/;

// Parses a positive id from a route parameter or query string.
export function parseId(raw: unknown, name = "id"): number {
  if (typeof raw !== "string" || !DIGITS.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw badRequest(`${name} must be a whole number`);
  }
  return Number(raw);
}

// Reads `limit` from the query string: a positive whole number, default `fallback`, capped at `max`.
export function readLimit(query: unknown, fallback = 50, max = 200): number {
  const raw = (query as Record<string, unknown> | undefined)?.limit ?? String(fallback);
  if (typeof raw !== "string" || !DIGITS.test(raw) || Number(raw) < 1) {
    throw badRequest("limit must be a positive whole number");
  }
  return Math.min(Number(raw), max);
}

// Reads `limit` (default 50, max 200) and `before` (optional id) from the query string.
export function readPaging(query: unknown): { limit: number; before: number | null } {
  const q = (query ?? {}) as Record<string, unknown>;
  const before = q.before === undefined ? null : parseId(q.before, "before");
  return { limit: readLimit(query), before };
}

// Fetches limit+1 rows upstream; the extra row tells us whether another page exists.
export function pageOf<T extends { id: number }>(
  rows: T[],
  limit: number,
): { items: T[]; next_before: number | null } {
  const more = rows.length > limit;
  const items = more ? rows.slice(0, limit) : rows;
  return { items, next_before: more ? items[items.length - 1].id : null };
}

// Requires a JSON object body (not null, not an array, not a scalar).
export function objectBody(body: unknown): Record<string, unknown> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw badRequest("body must be a JSON object");
  }
  return body as Record<string, unknown>;
}

// Optional text filter from the query string. Missing or empty means "no filter"; a repeated
// parameter or one longer than `max` characters is a 400.
export function readString(query: unknown, name: string, max = 200): string | undefined {
  const raw = (query as Record<string, unknown> | undefined)?.[name];
  if (raw === undefined || raw === "") return undefined;
  if (typeof raw !== "string" || raw.length > max) {
    throw badRequest(`${name} must be one value of at most ${max} characters`);
  }
  return raw;
}

// Optional 0/1 switch from the query string (`errors=1`). Only 0 and 1 are accepted.
export function readFlag(query: unknown, name: string): boolean {
  const raw = (query as Record<string, unknown> | undefined)?.[name];
  if (raw === undefined || raw === "0") return false;
  if (raw === "1") return true;
  throw badRequest(`${name} must be 0 or 1`);
}

// Turns an ISO time or "YYYY-MM-DD HH:MM:SS" into the UTC text SQLite stores in `ts`.
// A time without a zone is read as UTC.
export function utcSqlTime(raw: string, name: string): string {
  if (!/^\d{4}-\d{2}-\d{2}/.test(raw)) throw badRequest(`${name} must be an ISO time or YYYY-MM-DD HH:MM:SS (UTC)`);
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw)) return raw;
  let text = raw.replace(" ", "T");
  if (text.includes("T") && !/(Z|[+-]\d{2}:?\d{2})$/i.test(text)) text += "Z";
  const ms = Date.parse(text);
  if (Number.isNaN(ms)) throw badRequest(`${name} must be an ISO time or YYYY-MM-DD HH:MM:SS (UTC)`);
  return new Date(ms).toISOString().slice(0, 19).replace("T", " ");
}

// Optional time filter (`since`, `until`), already converted to the stored UTC text.
export function readTime(query: unknown, name: string): string | undefined {
  const raw = readString(query, name, 40);
  return raw === undefined ? undefined : utcSqlTime(raw, name);
}

// Optional time as milliseconds since the epoch, read like readTime (same formats, same 400).
export function readInstant(query: unknown, name: string): number | undefined {
  const raw = readTime(query, name);
  return raw === undefined ? undefined : Date.parse(`${raw.replace(" ", "T")}Z`);
}

// Runs fn in one write transaction; an ApiError thrown inside rolls everything back.
export function inTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

// Builds a WHERE clause from optional filters. Only the clause text is built here; every
// value travels as a bound parameter.
export class SqlWhere {
  private readonly clauses: string[] = [];
  readonly params: SQLInputValue[] = [];

  add(clause: string, ...values: SQLInputValue[]): this {
    this.clauses.push(clause);
    this.params.push(...values);
    return this;
  }

  get sql(): string {
    return this.clauses.length > 0 ? ` WHERE ${this.clauses.join(" AND ")}` : "";
  }
}
