import { api } from "./api";

// Documentation, version and changelog calls for the platform pages. Types mirror ui/src/routes/docs.ts and
// ui/src/routes/version.ts.

export interface DocSummary {
  name: string;
  title: string;
}

export interface DocDetail extends DocSummary {
  markdown: string;
}

export interface BuildInfo {
  name: string;
  version: string;
  commit: string;
  built: string;
}

export interface VersionInfo {
  ui: BuildInfo;
  // null when the proxy's /version does not answer; proxyError then says why.
  proxy: BuildInfo | null;
  proxyError?: string;
}

export interface Changelog {
  markdown: string;
}

export function listDocs(): Promise<DocSummary[]> {
  return api<DocSummary[]>("GET", "/docs");
}

export function getDoc(name: string): Promise<DocDetail> {
  return api<DocDetail>("GET", `/docs/${encodeURIComponent(name)}`);
}

export function getVersion(): Promise<VersionInfo> {
  return api<VersionInfo>("GET", "/version");
}

export function getChangelog(): Promise<Changelog> {
  return api<Changelog>("GET", "/changelog");
}
