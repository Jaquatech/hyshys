import type { FastifyInstance } from "fastify";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { notFound } from "../http.js";
import { readCapped } from "./docs.js";

const PROXY_TIMEOUT_MS = 2_000;
const UNKNOWN = "unknown";

export interface VersionDeps {
  debugUrl: string;
  fetch?: typeof fetch;
  // Repository root: CHANGELOG.md is read from here and git reports the commit from here.
  root: string;
  // Environment for HYSHYS_COMMIT and HYSHYS_BUILT. Defaults to process.env in app.ts.
  env: Record<string, string | undefined>;
}

export interface BuildInfo {
  name: string;
  version: string;
  commit: string;
  built: string;
}

// One line of git output for the checkout, run once at start. Any failure (no git, no repository) reads as unknown.
function gitLine(root: string, args: string[]): string {
  try {
    const out = execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5_000,
    }).trim();
    return out || UNKNOWN;
  } catch {
    return UNKNOWN;
  }
}

// Where the admin UI's build time comes from: HYSHYS_BUILT when set, else the committer date of HEAD.
export type BuiltSource = "env" | "commit" | "unknown";

export interface UiBuildInfo extends BuildInfo {
  builtSource: BuiltSource;
}

// The admin UI's own build info. The version comes from ui/package.json.
function uiBuildInfo(deps: VersionDeps): UiBuildInfo {
  const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version?: string };
  const fromEnv = deps.env.HYSHYS_COMMIT?.trim();
  const builtFromEnv = deps.env.HYSHYS_BUILT?.trim();
  const commitDate = builtFromEnv ? UNKNOWN : gitLine(deps.root, ["log", "-1", "--format=%cI", "HEAD"]);
  const built = builtFromEnv || commitDate;
  let builtSource: BuiltSource = "unknown";
  if (builtFromEnv) builtSource = "env";
  else if (commitDate !== UNKNOWN) builtSource = "commit";
  return {
    name: "hyshys-ui",
    version: pkg.version ?? UNKNOWN,
    commit: fromEnv || gitLine(deps.root, ["rev-parse", "--short", "HEAD"]),
    built,
    builtSource,
  };
}

// Reads the proxy's /version from the debug listener. Anything other than a JSON object answer is "not reachable".
async function proxyBuildInfo(deps: VersionDeps, doFetch: typeof fetch): Promise<BuildInfo | null> {
  const base = deps.debugUrl.replace(/\/+$/, "");
  try {
    const res = await doFetch(`${base}/version`, { signal: AbortSignal.timeout(PROXY_TIMEOUT_MS) });
    if (!res.ok) return null;
    const body = (await res.json()) as Partial<Record<keyof BuildInfo, unknown>> | null;
    if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
    const text = (v: unknown) => (typeof v === "string" && v !== "" ? v : UNKNOWN);
    return { name: text(body.name), version: text(body.version), commit: text(body.commit), built: text(body.built) };
  } catch {
    return null;
  }
}

// GET /api/version: both builds side by side. The proxy part is null with proxyError when it does not answer.
// GET /api/changelog: CHANGELOG.md as markdown, 404 when the file is missing.
export function registerVersion(app: FastifyInstance, deps: VersionDeps): void {
  const doFetch = deps.fetch ?? globalThis.fetch;
  const ui = uiBuildInfo(deps);

  app.get("/api/version", async () => {
    const proxy = await proxyBuildInfo(deps, doFetch);
    if (proxy === null) return { ui, proxy: null, proxyError: "proxy not reachable" };
    return { ui, proxy };
  });

  app.get("/api/changelog", async () => {
    const file = join(deps.root, "CHANGELOG.md");
    if (!existsSync(file)) throw notFound("not found");
    return { markdown: readCapped(file) };
  });
}
