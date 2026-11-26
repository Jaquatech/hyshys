import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { badRequest, inTransaction, notFound, objectBody, parseId } from "../http.js";

// Client API keys (db/schema.sql, table client_keys). The proxy only ever sees the SHA-256 hash of a key, so the
// full key is returned once, by POST, and never stored or listed. Keys are revoked, never deleted.
const CLIENT_RE = /^[A-Za-z0-9._-]{1,64}$/;
const KEY_PREFIX = "hh_";
const DISPLAY_PREFIX_LENGTH = 8;
const LABEL_MAX = 64;
// A client is "recent" when the proxy logged a request from it in this window.
const RECENT_DAYS = 30;

interface KeyRow {
  id: number;
  client: string;
  label: string;
  key_prefix: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export interface ClientKeyView {
  id: number;
  label: string;
  prefix: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export interface ClientOverview {
  name: string;
  rule_set: string; // name of the assigned rule set; "default" when unassigned
  requests_24h: number;
  hourly: number[]; // requests per hour, 24 entries, oldest first (the last one is the current hour)
  last_used_at: string | null; // latest last_used_at of its keys
  keys: ClientKeyView[]; // newest first, revoked keys included
}

export function validateClientName(v: unknown): string {
  if (typeof v !== "string" || !CLIENT_RE.test(v)) {
    throw badRequest("client must be 1 to 64 characters: letters, digits, . _ or -");
  }
  return v;
}

function validateLabel(v: unknown): string {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string" || v.length > LABEL_MAX) {
    throw badRequest(`label must be text of at most ${LABEL_MAX} characters`);
  }
  return v;
}

// Generates a key: "hh_" followed by 32 random bytes as base64url. Returns the key and its stored parts.
function newKey(): { key: string; hash: string; prefix: string } {
  const key = KEY_PREFIX + randomBytes(32).toString("base64url");
  return {
    key,
    hash: createHash("sha256").update(key).digest("hex"),
    prefix: key.slice(0, DISPLAY_PREFIX_LENGTH),
  };
}

function viewOf(row: KeyRow): ClientKeyView {
  return {
    id: row.id,
    label: row.label,
    prefix: row.key_prefix,
    created_at: row.created_at,
    last_used_at: row.last_used_at,
    revoked_at: row.revoked_at,
  };
}

export function registerClientKeys(app: FastifyInstance, db: DatabaseSync): void {
  // Every client name from keys, rule set assignments and recent events, with its set, its 24 h request count
  // and the latest use of its keys. Key hashes are not selected.
  const overview = db.prepare(`
    WITH recent AS (
      SELECT DISTINCT client FROM events
      WHERE client IS NOT NULL AND client <> '' AND ts >= datetime('now', '-${RECENT_DAYS} days')
    ), names AS (
      SELECT client FROM client_keys UNION SELECT client FROM client_rule_sets UNION SELECT client FROM recent
    ), requests AS (
      SELECT client, COUNT(*) AS n FROM events
      WHERE ts >= datetime('now', '-24 hours') AND client IS NOT NULL
      GROUP BY client
    ), used AS (
      SELECT client, MAX(last_used_at) AS last_used_at FROM client_keys GROUP BY client
    )
    SELECT n.client AS name,
      COALESCE(s.name, 'default') AS rule_set,
      COALESCE(r.n, 0) AS requests_24h,
      u.last_used_at AS last_used_at
    FROM names n
    LEFT JOIN client_rule_sets c ON c.client = n.client
    LEFT JOIN rule_sets s ON s.id = c.rule_set_id
    LEFT JOIN requests r ON r.client = n.client
    LEFT JOIN used u ON u.client = n.client
    ORDER BY n.client`);
  // Requests per client and whole hours back from now (0 = the current hour), for the 24 h sparkline.
  const hourlyRows = db.prepare(`
    SELECT client, CAST((strftime('%s','now') - strftime('%s', ts)) / 3600 AS INTEGER) AS ago, COUNT(*) AS n
    FROM events
    WHERE ts >= datetime('now', '-24 hours') AND client IS NOT NULL
    GROUP BY client, ago`);
  const keyRows = db.prepare(
    "SELECT id, client, label, key_prefix, created_at, last_used_at, revoked_at FROM client_keys ORDER BY id DESC",
  );
  const findKey = db.prepare(
    "SELECT id, client, label, key_prefix, created_at, last_used_at, revoked_at FROM client_keys WHERE id = ?",
  );
  const insertKey = db.prepare("INSERT INTO client_keys (client, label, key_hash, key_prefix) VALUES (?, ?, ?, ?)");
  // COALESCE keeps the first revocation time when a key is revoked twice.
  const revokeKey = db.prepare("UPDATE client_keys SET revoked_at = COALESCE(revoked_at, datetime('now')) WHERE id = ?");

  app.get("/api/client-keys", async () => {
    const byClient = new Map<string, ClientKeyView[]>();
    for (const row of keyRows.all() as unknown as KeyRow[]) {
      byClient.set(row.client, [...(byClient.get(row.client) ?? []), viewOf(row)]);
    }
    const hourly = new Map<string, number[]>();
    for (const row of hourlyRows.all() as { client: string; ago: number; n: number }[]) {
      const ago = Number(row.ago);
      if (ago < 0 || ago > 23) continue;
      const series = hourly.get(row.client) ?? new Array<number>(24).fill(0);
      series[23 - ago] += Number(row.n);
      hourly.set(row.client, series);
    }
    return (
      overview.all() as {
        name: string;
        rule_set: string;
        requests_24h: number;
        last_used_at: string | null;
      }[]
    ).map(
      (row): ClientOverview => ({
        name: row.name,
        rule_set: row.rule_set,
        requests_24h: Number(row.requests_24h),
        hourly: hourly.get(row.name) ?? new Array<number>(24).fill(0),
        last_used_at: row.last_used_at ?? null,
        keys: byClient.get(row.name) ?? [],
      }),
    );
  });

  // Creates a key for a client; the first key of a new name creates the client. The error text never includes
  // the request body, so a key can not leak into an error answer.
  app.post<{ Params: { client: string } }>("/api/clients/:client/keys", async (req, reply) => {
    const client = validateClientName(req.params.client);
    const body = req.body === undefined ? {} : objectBody(req.body);
    const label = validateLabel(body.label);
    const { key, hash, prefix } = newKey();

    const row = inTransaction(db, () => {
      const id = Number(insertKey.run(client, label, hash, prefix).lastInsertRowid);
      return findKey.get(id) as unknown as KeyRow;
    });
    reply.code(201);
    return {
      id: row.id,
      client: row.client,
      label: row.label,
      prefix: row.key_prefix,
      created_at: row.created_at,
      key,
    };
  });

  app.delete<{ Params: { id: string } }>("/api/client-keys/:id", async (req) => {
    const id = parseId(req.params.id);
    const row = inTransaction(db, () => {
      if (!findKey.get(id)) throw notFound("client key not found");
      revokeKey.run(id);
      return findKey.get(id) as unknown as KeyRow;
    });
    return { ...viewOf(row), client: row.client };
  });
}
