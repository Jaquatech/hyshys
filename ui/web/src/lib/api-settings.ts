import { api } from "@/lib/api";

// Platform settings (ui/src/routes/settings.ts). Kept apart from api.ts and types.ts, like api-client-keys.ts.

// The "Require API key" switch. Off by default; a request without a valid proxy key is refused with 401 when on.
export interface RequireKeyState {
  enabled: boolean;
  // Only in the answer to turning the switch on: how many database keys are active (environment keys not counted).
  active_keys?: number;
}

export const getRequireKey = () => api<RequireKeyState>("GET", "/settings/require-key");

export const setRequireKey = (enabled: boolean) =>
  api<RequireKeyState>("PUT", "/settings/require-key", { enabled });
