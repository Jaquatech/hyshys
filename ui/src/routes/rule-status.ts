import type { FastifyInstance } from "fastify";
import { createRelay, type RelayDeps } from "./relay.js";

// Read-only relays for the rules and tester pages: rule load status and the built-in rule list.
// Both static paths are registered next to /api/rules/:id; only PUT and DELETE use that parameter.
export function registerRuleStatus(app: FastifyInstance, deps: RelayDeps): void {
  const relay = createRelay(deps);

  app.get("/api/rules/status", async (_req, reply) => {
    const res = await relay({ method: "GET", path: "/rules/status" });
    return reply.code(res.status).send(res.payload);
  });

  app.get("/api/rules/builtin", async (_req, reply) => {
    const res = await relay({ method: "GET", path: "/rules/builtin" });
    return reply.code(res.status).send(res.payload);
  });
}
