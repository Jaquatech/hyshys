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

// Where the admin UI's build date comes from: "env" (HYSHYS_BUILT), "commit" (committer date of HEAD) or unknown.
export type BuiltSource = "env" | "commit" | "unknown";

export interface UiBuildInfo extends BuildInfo {
  builtSource: BuiltSource;
}

// Listeners, upstream, storage and retention (ui/src/routes/version.ts). Plain settings only, never a key.
export interface SystemInfo {
  live_addr: string;
  debug_addr: string;
  ui_addr: string;
  upstream_host: string;
  db_bytes: number;
  retention_hours: number;
  retention_days: number;
}

export interface VersionInfo {
  ui: UiBuildInfo;
  // Absent when the admin API is older than this field.
  system?: SystemInfo;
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

// Third-party packages (ui/src/routes/licenses.ts). Scope is "ui", "web" or "ui, web".
export interface NpmPackage {
  name: string;
  version: string;
  license: string;
  scope: string;
}

export interface GoModule {
  name: string;
  version: string;
  indirect: boolean;
}

export interface LicenseSummary {
  license: string;
  count: number;
}

export interface Licenses {
  // The first "Copyright (c) ..." line of LICENSE; null when the file is missing or has no such line.
  copyright: string | null;
  npm: NpmPackage[];
  go: GoModule[];
  summary: LicenseSummary[];
}

export function getLicenses(): Promise<Licenses> {
  return api<Licenses>("GET", "/licenses");
}
