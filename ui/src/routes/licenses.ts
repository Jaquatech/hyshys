import type { FastifyInstance } from "fastify";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// The response lists at most this many entries (npm and Go together). npm entries come first.
export const MAX_LICENSE_ENTRIES = 2000;

const UNKNOWN = "unknown";
const NODE_MODULES = "node_modules/";

export interface LicensesDeps {
  // Repository root: ui/package-lock.json, ui/web/package-lock.json and go.mod are read from here.
  root: string;
}

export interface NpmPackage {
  name: string;
  version: string;
  license: string;
  // "ui", "web" or "ui, web" when both lockfiles list the package.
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
  // The first "Copyright (c) ..." line of LICENSE, null when the file is missing or has no such line.
  copyright: string | null;
  npm: NpmPackage[];
  go: GoModule[];
  summary: LicenseSummary[];
}

interface LockEntry {
  version?: unknown;
  license?: unknown;
  dev?: unknown;
}

// The license field as one string. Old packages give an object with a type; anything else is unknown.
function licenseOf(value: unknown): string {
  if (typeof value === "string" && value.trim() !== "") return value.trim();
  if (typeof value === "object" && value !== null && typeof (value as { type?: unknown }).type === "string") {
    return ((value as { type: string }).type).trim() || UNKNOWN;
  }
  return UNKNOWN;
}

// A lockfile that is missing reads as no packages. A file that exists but is not JSON is an error.
function readLockPackages(file: string): Record<string, LockEntry> {
  if (!existsSync(file)) return {};
  const lock = JSON.parse(readFileSync(file, "utf8")) as { packages?: unknown };
  if (typeof lock.packages !== "object" || lock.packages === null) return {};
  return lock.packages as Record<string, LockEntry>;
}

// Installed packages of both admin lockfiles, development dependencies skipped, de-duplicated on name and version.
export function npmPackages(root: string): NpmPackage[] {
  const byKey = new Map<string, NpmPackage & { scopes: Set<string> }>();
  const lockfiles: Array<{ scope: string; file: string }> = [
    { scope: "ui", file: join(root, "ui", "package-lock.json") },
    { scope: "web", file: join(root, "ui", "web", "package-lock.json") },
  ];

  for (const { scope, file } of lockfiles) {
    for (const [path, entry] of Object.entries(readLockPackages(file))) {
      // The root entry ("") and anything outside node_modules/ is not an installed package.
      if (!path.startsWith(NODE_MODULES) || entry.dev === true) continue;
      // Nested installs (node_modules/a/node_modules/b) take the name after the last node_modules/.
      const name = path.slice(path.lastIndexOf(NODE_MODULES) + NODE_MODULES.length);
      const version = typeof entry.version === "string" && entry.version !== "" ? entry.version : UNKNOWN;
      const key = `${name}@${version}`;
      const license = licenseOf(entry.license);
      const existing = byKey.get(key);
      if (existing) {
        existing.scopes.add(scope);
        if (existing.license === UNKNOWN) existing.license = license;
      } else {
        byKey.set(key, { name, version, license, scope: "", scopes: new Set([scope]) });
      }
    }
  }

  return [...byKey.values()]
    .map(({ scopes, ...pkg }) => ({ ...pkg, scope: [...scopes].sort().join(", ") }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

// The require directives of go.mod: the block form and the one-line form. Each gives a module path and a version.
export function parseGoMod(text: string): GoModule[] {
  const modules: GoModule[] = [];
  let inBlock = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (inBlock) {
      if (line === ")") inBlock = false;
      else addRequire(modules, line);
    } else if (line === "require (") {
      inBlock = true;
    } else if (line.startsWith("require ")) {
      addRequire(modules, line.slice("require ".length));
    }
  }
  return modules.sort((a, b) => a.name.localeCompare(b.name));
}

// One requirement "path version [// indirect]". Anything without a version is not a requirement.
function addRequire(modules: GoModule[], spec: string): void {
  const [body, ...comment] = spec.split("//");
  const parts = body.trim().split(/\s+/);
  if (parts.length < 2 || parts[0] === "") return;
  modules.push({
    name: parts[0],
    version: parts[1],
    indirect: comment.join("//").trim().startsWith("indirect"),
  });
}

function goModules(root: string): GoModule[] {
  const file = join(root, "go.mod");
  return existsSync(file) ? parseGoMod(readFileSync(file, "utf8")) : [];
}

const COPYRIGHT = /^\s*Copyright \(c\)/i;

// The copyright line of the repository LICENSE, trimmed. Null when the file is missing or has no such line.
export function copyrightLine(root: string): string | null {
  const file = join(root, "LICENSE");
  if (!existsSync(file)) return null;
  const line = readFileSync(file, "utf8").split(/\r?\n/).find((text) => COPYRIGHT.test(text));
  return line === undefined ? null : line.trim();
}

// Count of npm packages per license, most common first (ties by license name).
function summarize(packages: NpmPackage[]): LicenseSummary[] {
  const counts = new Map<string, number>();
  for (const pkg of packages) counts.set(pkg.license, (counts.get(pkg.license) ?? 0) + 1);
  return [...counts]
    .map(([license, count]) => ({ license, count }))
    .sort((a, b) => b.count - a.count || a.license.localeCompare(b.license));
}

// The packages of the admin UI (npm) and the Go modules of the proxy, read at request time, capped as one list.
export function readLicenses(root: string): Licenses {
  const npm = npmPackages(root).slice(0, MAX_LICENSE_ENTRIES);
  const go = goModules(root).slice(0, MAX_LICENSE_ENTRIES - npm.length);
  return { copyright: copyrightLine(root), npm, go, summary: summarize(npm) };
}

// GET /api/licenses: third-party packages with their licences (npm) and the Go modules.
export function registerLicenses(app: FastifyInstance, deps: LicensesDeps): void {
  app.get("/api/licenses", async () => readLicenses(deps.root));
}
