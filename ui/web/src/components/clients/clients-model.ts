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
