import Fastify from "fastify";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

const dbPath = process.env.HYSHYS_DB ?? "../hyshys.db";
const db = new DatabaseSync(dbPath);
db.exec(readFileSync(new URL("../../db/schema.sql", import.meta.url), "utf8"));

const app = Fastify({ logger: true });

app.get("/api/health", async () => ({ status: "ok", name: "hyshys-ui" }));

// TODO(Phase 2): rules CRUD, sessions, rule tester, SSE live stream

await app.listen({ host: "127.0.0.1", port: Number(process.env.HYSHYS_UI_PORT ?? 8788) });
