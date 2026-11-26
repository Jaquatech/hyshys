import type { ClientKey, ClientOverview } from "@/lib/api-client-keys";
import { relativeTime } from "@/lib/time";

// Pure helpers for the Clients page. The rules match ui/src/routes/client-keys.ts.
const CLIENT_NAME = /^[A-Za-z0-9._-]{1,64}$/;
export const LABEL_MAX = 64;

// The message for a bad client name, or null when the name is valid. The name is trimmed first.
export function clientNameError(name: string): string | null {
  return CLIENT_NAME.test(name.trim()) ? null : "Use 1 to 64 letters, digits, . _ or -.";
}

export function labelError(label: string): string | null {
  return label.length <= LABEL_MAX ? null : `Use at most ${LABEL_MAX} characters.`;
}

// Keys that still work (not revoked), newest first as the API sends them.
export function activeKeys(client: ClientOverview): ClientKey[] {
  return client.keys.filter((key) => key.revoked_at === null);
}

// The key prefix as shown in lists: the first characters, then an ellipsis.
export function prefixText(prefix: string): string {
  return `${prefix}…`;
}

// "never" when the key or client was never used, otherwise a relative time.
export function lastUsedText(ts: string | null, now: number = Date.now()): string {
  return ts === null ? "never" : relativeTime(ts, now);
}

// Name for a key in dialogs and confirmations: its label, else its prefix.
export function keyName(key: ClientKey): string {
  return key.label !== "" ? key.label : prefixText(key.prefix);
}

// ---- Cards ----

// Avatar colours as token classes (no raw colours). The tone depends only on the name, so a client keeps its colour.
export const AVATAR_TONES = [
  "bg-hush/20 text-hush",
  "bg-sky/20 text-sky",
  "bg-safe/20 text-safe",
  "bg-warning/20 text-warning",
  "bg-violet/20 text-violet",
  "bg-raw/20 text-raw",
] as const;

// FNV-1a over the UTF-16 code units: small, stable and the same on every machine.
export function nameHash(name: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) {
    hash ^= name.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

export function avatarTone(name: string): string {
  return AVATAR_TONES[nameHash(name) % AVATAR_TONES.length];
}

export function avatarInitial(name: string): string {
  return (name.trim().charAt(0) || "?").toUpperCase();
}

// "key": at least one active database key names the client reliably. "header": only the X-HysHys-Client header
// (or an environment key, which this page cannot see) names it, and anyone can send that header.
export type Identity = "key" | "header";

export function identityOf(client: ClientOverview): Identity {
  return activeKeys(client).length > 0 ? "key" : "header";
}

export const IDENTITY_LABEL: Record<Identity, string> = { key: "Proxy key", header: "Header only" };

// Clients that Require API key would turn away: those without an active database key.
export function headerOnlyCount(clients: ClientOverview[]): number {
  return clients.filter((client) => identityOf(client) === "header").length;
}

// The points of a sparkline in a width x height box (y grows downwards). A flat or empty series is a line at the
// bottom, so a quiet client does not look busy.
export function sparklinePoints(values: number[], width: number, height: number): string {
  if (values.length === 0) return "";
  const max = Math.max(...values, 0);
  const step = values.length > 1 ? width / (values.length - 1) : 0;
  return values
    .map((v, i) => {
      const y = max === 0 ? height : height - (v / max) * height;
      return `${Math.round(i * step * 10) / 10},${Math.round(y * 10) / 10}`;
    })
    .join(" ");
}
