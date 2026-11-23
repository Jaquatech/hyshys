import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { pageOf, readFlag, readPaging, readString, readTime, SqlWhere } from "../http.js";

interface DebugRow {
  id: number;
  ts: string;
  client: string | null;
  model: string | null;
  original: string;
  cleaned: string;
  matches: string;
}

const MAX_QUERY = 100;

// JSON columns are returned parsed; a value that is not valid JSON is returned as the raw string.
const parseJsonText = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

// Escapes LIKE wildcards so that `%` and `_` in the search text match literally.
const escapeLike = (text: string): string => text.replace(/[\\%_]/g, (c) => `\\${c}`);

export function registerDebug(app: FastifyInstance, db: DatabaseSync): void {
  const clear = db.prepare("DELETE FROM debug_events");

  app.get("/api/debug", async (req) => {
    const q = req.query;
    const { limit, before } = readPaging(q);
    const where = new SqlWhere();
    const client = readString(q, "client");
    if (client !== undefined) where.add("client = ?", client);
    const model = readString(q, "model");
    if (model !== undefined) where.add("model = ?", model);
    const since = readTime(q, "since");
    if (since !== undefined) where.add("ts >= ?", since);
    const until = readTime(q, "until");
    if (until !== undefined) where.add("ts <= ?", until);
    if (readFlag(q, "matches")) where.add("TRIM(matches) NOT IN ('', '[]')");
    const text = readString(q, "q", MAX_QUERY);
    if (text !== undefined) where.add("original LIKE ? ESCAPE '\\'", `%${escapeLike(text)}%`);
    if (before !== null) where.add("id < ?", before);

    const rows = db
      .prepare(
        `SELECT id, ts, client, model, original, cleaned, matches FROM debug_events${where.sql} ORDER BY id DESC LIMIT ?`,
      )
      .all(...where.params, limit + 1) as unknown as DebugRow[];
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
