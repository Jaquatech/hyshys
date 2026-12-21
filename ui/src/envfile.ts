import { readFileSync } from "node:fs";

const PREFIX = "HYSHYS_";
const BOM = "\uFEFF";

// Reads a .env file text and keeps only HYSHYS_* keys, matching Go's internal/envfile.
// Later lines override earlier ones with the same key.
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  const content = text.startsWith(BOM) ? text.slice(1) : text;
  for (const raw of content.split(/\r?\n/)) {
    let line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    if (line.startsWith("export ")) line = line.slice("export ".length).trimStart();
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    if (!key.startsWith(PREFIX)) continue;
    let value = line.slice(eq + 1).trim();
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value[value.length - 1] === value[0]) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

// Loads HYSHYS_* keys from the first existing paths (later files override earlier ones). Missing files are ignored.
export function loadEnvFiles(paths: (string | URL)[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const path of paths) {
    try {
      Object.assign(out, parseEnvFile(readFileSync(path, "utf8")));
    } catch (err: unknown) {
      if (typeof err === "object" && err !== null && "code" in err && err.code === "ENOENT") continue;
      throw err;
    }
  }
  return out;
}
