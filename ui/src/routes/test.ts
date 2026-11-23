import type { FastifyInstance } from "fastify";
import { ApiError, badRequest, objectBody } from "../http.js";

const MAX_TEXT = 20000;
const RELAY_TIMEOUT_MS = 10_000;

export interface RelayDeps {
  debugUrl: string;
  fetch?: typeof fetch;
}

// Relays "test this text" to the proxy's debug listener. Never forwards request headers.
export function registerTestRelay(app: FastifyInstance, deps: RelayDeps): void {
  const doFetch = deps.fetch ?? globalThis.fetch;
  const target = `${deps.debugUrl.replace(/\/+$/, "")}/rules/test`;

  app.post("/api/test", async (req, reply) => {
    const body = objectBody(req.body);
    if (typeof body.text !== "string") throw badRequest("text must be a string");
    if (body.text.length > MAX_TEXT) throw badRequest(`text must be at most ${MAX_TEXT} characters`);
    if (body.rules !== undefined && !Array.isArray(body.rules)) throw badRequest("rules must be an array");

    let status: number;
    let raw: string;
    try {
      const res = await doFetch(target, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(RELAY_TIMEOUT_MS),
      });
      status = res.status;
      raw = await res.text();
    } catch {
      throw new ApiError(502, "proxy not reachable");
    }

    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      throw new ApiError(502, "proxy returned a body that is not JSON");
    }
    return reply.code(status).send(payload);
  });
}
