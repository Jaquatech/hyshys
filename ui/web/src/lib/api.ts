import type {
  DebugEvent,
  EventRecord,
  Health,
  Page,
  PageParams,
  Rule,
  RuleCreate,
  RuleUpdate,
  Stats,
  TestRequest,
  TestResponse,
} from "./types";

// Thrown for every non-2xx answer. The message is the server's {"error": "..."} text when present.
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

// Called when any call (except the sign-in itself) gets 401: the auth provider clears the user.
let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

// Calls the admin API under /api. Sends JSON bodies, parses JSON answers, throws ApiError otherwise.
// An optional signal lets the caller cancel the request (the live tester aborts stale runs).
// Every write sends X-Requested-With: hyshys, the second layer of CSRF protection behind the session cookie.
export async function api<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  const init: RequestInit = { method, headers };
  if (method !== "GET") headers["X-Requested-With"] = "hyshys";
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  if (signal !== undefined) init.signal = signal;

  const res = await fetch(`/api${path}`, init);
  if (res.status === 401 && path !== "/auth/login") unauthorizedHandler?.();
  const text = await res.text();

  let payload: unknown;
  if (text !== "") {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = undefined;
    }
  }

  if (!res.ok) {
    const serverMessage =
      typeof payload === "object" && payload !== null && "error" in payload ? payload.error : undefined;
    const message = typeof serverMessage === "string" ? serverMessage : `HTTP ${res.status}`;
    throw new ApiError(res.status, message);
  }
  if (text === "") return undefined as T;
  if (payload === undefined) throw new ApiError(res.status, "response is not JSON");
  return payload as T;
}

function withQuery(path: string, params: object): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params as Record<string, unknown>)) {
    if (value !== undefined) query.set(key, String(value));
  }
  const qs = query.toString();
  return qs === "" ? path : `${path}?${qs}`;
}

export const getHealth = () => api<Health>("GET", "/health");

export const listRules = () => api<Rule[]>("GET", "/rules");
export const createRule = (body: RuleCreate) => api<Rule>("POST", "/rules", body);
export const updateRule = (id: number, body: RuleUpdate) => api<Rule>("PUT", `/rules/${id}`, body);
export const deleteRule = (id: number) => api<void>("DELETE", `/rules/${id}`);

export const listDebug = (params: PageParams = {}) =>
  api<Page<DebugEvent>>("GET", withQuery("/debug", params));
export const clearDebug = () => api<{ deleted: number }>("DELETE", "/debug");

export const listEvents = (params: PageParams = {}) =>
  api<Page<EventRecord>>("GET", withQuery("/events", params));
export const getStats = () => api<Stats>("GET", "/stats");

export const testRules = (req: TestRequest, signal?: AbortSignal) =>
  api<TestResponse>("POST", "/test", req, signal);
