import type { RelayRoute } from "@/lib/api-relay";

// Pure helpers for the Relay routes page. The server (ui/src/routes/relay-routes.ts) has the final say.

export const RELAY_BASE = "http://127.0.0.1:8792";

export const routeUrl = (id: string) => `${RELAY_BASE}/r/${id}/`;

// A route id suggested from a name: lower case, a-z 0-9 and -, at most 40 characters, starting with a letter or digit.
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
}

export type RouteStatus = "On" | "Off" | "Dry run";

// Off wins over Dry run: a disabled route does nothing.
export function routeStatus(route: Pick<RelayRoute, "enabled" | "dry_run">): RouteStatus {
  if (!route.enabled) return "Off";
  return route.dry_run ? "Dry run" : "On";
}

// Copy-ready PowerShell call. The X-HysHys-Key header only when the route requires a key.
export function powershellExample(route: Pick<RelayRoute, "id" | "require_key" | "methods">): string {
  const headers = route.require_key
    ? "@{ Authorization = 'Bearer <your target token>'; 'X-HysHys-Key' = 'hh_...' }"
    : "@{ Authorization = 'Bearer <your target token>' }";
  const method = route.methods.includes("POST") ? "Post" : titleCase(route.methods[0] ?? "POST");
  return `Invoke-RestMethod -Uri ${routeUrl(route.id)} -Method ${method} -ContentType 'application/json' -Headers ${headers} -Body '{...}'`;
}

function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();
}

export function sameMethods(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((m) => b.includes(m));
}
