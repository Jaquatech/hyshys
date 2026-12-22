import { api } from "@/lib/api";

// Upstreams and model routes (ui/src/routes/model-routing.ts).

export interface Upstream {
  id: string;
  name: string;
  base_url: string;
  has_key: boolean;
  max_concurrent: number;
  max_queue: number;
  queue_timeout_s: number;
  enabled: boolean;
  requests_24h: number;
  created_at: string;
  updated_at: string;
}

export interface UpstreamsResponse {
  master_key_configured: boolean;
  upstreams: Upstream[];
}

export interface UpstreamInput {
  id?: string;
  name?: string;
  base_url?: string;
  api_key?: string;
  clear_api_key?: boolean;
  max_concurrent?: number;
  max_queue?: number;
  queue_timeout_s?: number;
  enabled?: boolean;
}

export interface ModelRoute {
  id: number;
  pattern: string;
  upstream_id: string;
  upstream_name: string;
  upstream_enabled: boolean;
  rule_set_id: number | null;
  rule_set_name: string | null; // null: follow caller's rule set
  enabled: boolean;
  created_at: string;
  updated_at: string;
}

export interface ModelRouteInput {
  pattern?: string;
  upstream_id?: string;
  rule_set_id?: number | null;
  enabled?: boolean;
}

export type ProviderType = "anthropic" | "openai" | "ollama" | "local-openai";

export interface TestUpstreamInput {
  base_url: string;
  type: ProviderType;
  upstream_id?: string;
  api_key?: string;
}

export interface TestUpstreamResult {
  ok: boolean;
  status: number | null;
  latency_ms: number;
  models: string[];
  message: string;
}

export const listUpstreams = () => api<UpstreamsResponse>("GET", "/upstreams");
export const createUpstream = (body: UpstreamInput) => api<Upstream>("POST", "/upstreams", body);
export const updateUpstream = (id: string, body: UpstreamInput) =>
  api<Upstream>("PUT", `/upstreams/${encodeURIComponent(id)}`, body);
export const deleteUpstream = (id: string) => api<void>("DELETE", `/upstreams/${encodeURIComponent(id)}`);
export const testUpstreamConnection = (body: TestUpstreamInput) =>
  api<TestUpstreamResult>("POST", "/upstreams/test", body);

export const listModelRoutes = () => api<ModelRoute[]>("GET", "/model-routes");
export const createModelRoute = (body: ModelRouteInput) => api<ModelRoute>("POST", "/model-routes", body);
export const updateModelRoute = (id: number, body: ModelRouteInput) =>
  api<ModelRoute>("PUT", `/model-routes/${id}`, body);
export const deleteModelRoute = (id: number) => api<void>("DELETE", `/model-routes/${id}`);
