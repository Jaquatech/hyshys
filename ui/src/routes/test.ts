import type { FastifyInstance } from "fastify";
import { badRequest, objectBody } from "../http.js";
import { createRelay, type RelayDeps } from "./relay.js";

const MAX_TEXT = 20000;

// Relays "test this text" to the proxy's debug listener. Never forwards request headers.
export function registerTestRelay(app: FastifyInstance, deps: RelayDeps): void {
  const relay = createRelay(deps);

  app.post("/api/test", async (req, reply) => {
    const body = objectBody(req.body);
    if (typeof body.text !== "string") throw badRequest("text must be a string");
    if (body.text.length > MAX_TEXT) throw badRequest(`text must be at most ${MAX_TEXT} characters`);
    if (body.rules !== undefined && !Array.isArray(body.rules)) throw badRequest("rules must be an array");

    const res = await relay({ method: "POST", path: "/rules/test", body });
    return reply.code(res.status).send(res.payload);
  });
}
