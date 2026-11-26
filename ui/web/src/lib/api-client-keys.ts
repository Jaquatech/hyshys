import { api } from "@/lib/api";

// Client API keys (ui/src/routes/client-keys.ts). Kept apart from api.ts and types.ts, like api-rule-sets.ts.

// One key of a client. Revoked keys stay in the list; their `revoked_at` is set. The full key is never listed.
export interface ClientKey {
  id: number;
  label: string;
  prefix: string; // first 8 characters of the key, shown as "<prefix>…"
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

// A client with its rule set, requests of the last 24 hours and its keys (newest first).
export interface ClientOverview {
  name: string;
  rule_set: string; // "default" when unassigned
  requests_24h: number;
  hourly: number[]; // 24 request counts, oldest first; the last one is the current hour
  last_used_at: string | null;
  keys: ClientKey[];
}

// The answer to a key creation. `key` is the only copy of the full key; it is shown once and never stored.
export interface CreatedKey {
  id: number;
  client: string;
  label: string;
  prefix: string;
  created_at: string;
  key: string;
}

export const listClientKeys = () => api<ClientOverview[]>("GET", "/client-keys");

export const createClientKey = (client: string, label: string) =>
  api<CreatedKey>("POST", `/clients/${encodeURIComponent(client)}/keys`, label === "" ? {} : { label });

export const revokeClientKey = (id: number) => api<ClientKey & { client: string }>("DELETE", `/client-keys/${id}`);
