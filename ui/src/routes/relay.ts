import { ApiError } from "../http.js";

const RELAY_TIMEOUT_MS = 10_000;

export interface RelayDeps {
  debugUrl: string;
  fetch?: typeof fetch;
}

export interface RelayRequest {
  method: "GET" | "POST";
  path: string; // proxy path, e.g. /rules/test
  body?: unknown; // sent as JSON when set
}

export interface RelayReply {
  status: number;
  payload: unknown;
}

// Calls the proxy's debug listener. Never forwards request headers. An unreachable proxy or a body
// that is not JSON answers 502 with {error}; any other status is passed through by the caller.
export function createRelay(deps: RelayDeps): (req: RelayRequest) => Promise<RelayReply> {
  const doFetch = deps.fetch ?? globalThis.fetch;
  const base = deps.debugUrl.replace(/\/+$/, "");

  return async ({ method, path, body }) => {
    let status: number;
    let raw: string;
    try {
      const res = await doFetch(`${base}${path}`, {
        method,
        headers: body === undefined ? {} : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(RELAY_TIMEOUT_MS),
      });
      status = res.status;
      raw = await res.text();
    } catch {
      throw new ApiError(502, "proxy not reachable");
    }

    try {
      return { status, payload: JSON.parse(raw) };
    } catch {
      throw new ApiError(502, "proxy returned a body that is not JSON");
    }
  };
}
