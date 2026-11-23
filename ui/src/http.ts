// Shared HTTP helpers: error type, id and paging parsing, page shape.

export class ApiError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export const badRequest = (message: string): ApiError => new ApiError(400, message);
export const notFound = (message: string): ApiError => new ApiError(404, message);

const DIGITS = /^\d+$/;

// Parses a positive id from a route parameter or query string.
export function parseId(raw: unknown, name = "id"): number {
  if (typeof raw !== "string" || !DIGITS.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw badRequest(`${name} must be a whole number`);
  }
  return Number(raw);
}

// Reads `limit` (default 50, max 200) and `before` (optional id) from the query string.
export function readPaging(query: unknown): { limit: number; before: number | null } {
  const q = (query ?? {}) as Record<string, unknown>;
  const limitRaw = q.limit ?? "50";
  if (typeof limitRaw !== "string" || !DIGITS.test(limitRaw) || Number(limitRaw) < 1) {
    throw badRequest("limit must be a positive whole number");
  }
  const before = q.before === undefined ? null : parseId(q.before, "before");
  return { limit: Math.min(Number(limitRaw), 200), before };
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
