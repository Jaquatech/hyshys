import { api, ApiError } from "@/lib/api";

// Test lab (ui/src/routes/testlab.ts). Kept apart from api.ts and types.ts, like api-relay.ts.

// One entry of a case's `fields`: a JSON path, a generator type and that generator's own parameters.
export interface TestlabField {
  path: string;
  type: string;
  [param: string]: unknown;
}

export interface TestlabCase {
  id: number;
  name: string;
  route_id: string;
  message: unknown;
  fields: TestlabField[];
  id_field: string;
  per_minute: number;
  total: number;
  seed: number;
  created_at: string;
  updated_at: string;
}

// What create, change and preview take (no id and no timestamps).
export interface TestlabCaseInput {
  name: string;
  route_id: string;
  message: unknown;
  fields: TestlabField[];
  id_field: string;
  per_minute: number;
  total: number;
  seed: number;
}

export interface TestlabStatus {
  state: "idle" | "running" | "done" | "stopped";
  job_id?: string;
  route?: string;
  total: number;
  sent: number;
  ok: number;
  failed: number;
  last_status: number;
}

export interface TestlabGenerator {
  name: string;
  description: string;
  params?: string;
}

export interface TestlabRecord {
  field: string;
  generator: string;
  value: string;
}

export interface TestlabPreview {
  msg_id: string;
  message: unknown;
  values: TestlabRecord[];
}

export const listTestlabCases = () => api<TestlabCase[]>("GET", "/testlab/cases");
export const createTestlabCase = (body: TestlabCaseInput) => api<TestlabCase>("POST", "/testlab/cases", body);
export const updateTestlabCase = (id: number, body: Partial<TestlabCaseInput>) =>
  api<TestlabCase>("PUT", `/testlab/cases/${id}`, body);
export const deleteTestlabCase = (id: number) => api<void>("DELETE", `/testlab/cases/${id}`);

// The token and key only pass through to the proxy; the API never stores them.
export const startTestlabCase = (id: number, secrets: { authorization?: string; hyshys_key?: string }) =>
  api<TestlabStatus>("POST", `/testlab/cases/${id}/start`, secrets);
export const stopTestlab = () => api<TestlabStatus>("POST", "/testlab/stop", {});
export const getTestlabStatus = () => api<TestlabStatus>("GET", "/testlab/status");
export const listTestlabGenerators = () =>
  api<{ generators: TestlabGenerator[] }>("GET", "/testlab/generators").then((r) => r.generators);
export const previewTestlab = (body: TestlabCaseInput) => api<TestlabPreview>("POST", "/testlab/preview", body);

// The sent values are CSV, not JSON, so this does not go through api().
export async function fetchTestlabTruth(): Promise<string> {
  const res = await fetch("/api/testlab/truth", { headers: { Accept: "text/csv" } });
  const text = await res.text();
  if (!res.ok) throw new ApiError(res.status, `HTTP ${res.status}`);
  return text;
}
