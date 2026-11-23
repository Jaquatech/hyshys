import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { pageOf, readPaging } from "../http.js";

interface DebugRow {
  id: number;
  ts: string;
  client: string | null;
  model: string | null;
  original: string;
  cleaned: string;
  matches: string;
}

// JSON columns are returned parsed; a value that is not valid JSON is returned as the raw string.
const parseJsonText = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

export function registerDebug(app: FastifyInstance, db: DatabaseSync): void {
  const newest = db.prepare(
    "SELECT id, ts, client, model, original, cleaned, matches FROM debug_events ORDER BY id DESC LIMIT ?",
  );
  const before = db.prepare(
    "SELECT id, ts, client, model, original, cleaned, matches FROM debug_events " +
      "WHERE id < ? ORDER BY id DESC LIMIT ?",
  );
  const clear = db.prepare("DELETE FROM debug_events");

  app.get("/api/debug", async (req) => {
    const { limit, before: cursor } = readPaging(req.query);
    const rows = (
      cursor === null ? newest.all(limit + 1) : before.all(cursor, limit + 1)
    ) as unknown as DebugRow[];
    const page = pageOf(rows, limit);
    return {
      items: page.items.map((r) => ({
        id: r.id,
        ts: r.ts,
        client: r.client,
        model: r.model,
        original: parseJsonText(r.original),
        cleaned: parseJsonText(r.cleaned),
        matches: parseJsonText(r.matches),
      })),
      next_before: page.next_before,
    };
  });

  app.delete("/api/debug", async () => ({ deleted: Number(clear.run().changes) }));
}
