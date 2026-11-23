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

// Calls the admin API under /api. Sends JSON bodies, parses JSON answers, throws ApiError otherwise.
export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  const init: RequestInit = { method, headers };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }

  const res = await fetch(`/api${path}`, init);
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

function withQuery(path: string, params: Record<string, number | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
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

export const testRules = (req: TestRequest) => api<TestResponse>("POST", "/test", req);
