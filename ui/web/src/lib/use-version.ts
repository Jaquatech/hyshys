import { type BuildInfo, type VersionInfo, getVersion } from "./api-docs";
import { type LoadState, useLoad } from "./use-load";

const UNKNOWN = "unknown";

// GET /api/version once per mount: the sidebar footer and the Version page each ask for it when they mount.
export function useVersion(): LoadState<VersionInfo> {
  return useLoad(getVersion, "version");
}

// True when the proxy answered and both sides know their version and the two differ.
export function versionsDiffer(ui: BuildInfo, proxy: BuildInfo | null): boolean {
  return proxy !== null && ui.version !== UNKNOWN && proxy.version !== UNKNOWN && ui.version !== proxy.version;
}
