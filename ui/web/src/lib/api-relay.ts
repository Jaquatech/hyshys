import { api } from "@/lib/api";

// Relay routes (ui/src/routes/relay-routes.ts). Kept apart from api.ts and types.ts, like api-client-keys.ts.

export const RELAY_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

export interface RelayRoute {
  id: string;
  name: string;
  target_url: string;
  methods: string[];
  rule_set_id: number | null;
  rule_set_name: string | null; // null: default
  require_key: boolean;
  dry_run: boolean;
  enabled: boolean;
  max_body_kb: number;
  timeout_s: number;
  use_client_set: boolean; // follow the caller's rule set when its key names a client with one
  requests_24h: number;
  created_at: string;
  updated_at: string;
}

// What the dialog sends. A change sends only the fields that differ (and never `id`).
export interface RelayRouteInput {
  id?: string;
  name?: string;
  target_url?: string;
  methods?: string[];
  rule_set_id?: number | null;
  require_key?: boolean;
  dry_run?: boolean;
  enabled?: boolean;
  max_body_kb?: number;
  timeout_s?: number;
  use_client_set?: boolean;
}

export const listRelayRoutes = () => api<RelayRoute[]>("GET", "/relay-routes");
export const createRelayRoute = (body: RelayRouteInput) => api<RelayRoute>("POST", "/relay-routes", body);
export const updateRelayRoute = (id: string, body: RelayRouteInput) =>
  api<RelayRoute>("PUT", `/relay-routes/${encodeURIComponent(id)}`, body);
export const deleteRelayRoute = (id: string) => api<void>("DELETE", `/relay-routes/${encodeURIComponent(id)}`);
