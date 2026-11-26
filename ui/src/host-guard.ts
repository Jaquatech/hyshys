import type { FastifyInstance } from "fastify";

const BUILTIN_HOSTS = ["localhost", "127.0.0.1", "::1"];
const STATE_CHANGING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function normalize(host: string): string {
  return host.trim().toLowerCase().replace(/\.$/, "");
}

// "Host" header value to a bare lower-case name: no port, no IPv6 brackets. "" when missing.
function hostName(hostport: string | undefined): string {
  let h = hostport ?? "";
  if (h.startsWith("[")) {
    const end = h.indexOf("]");
    if (end > 0) h = h.slice(1, end);
  } else if (h.split(":").length === 2) {
    h = h.split(":")[0];
  }
  return normalize(h);
}

// Parses HYSHYS_ALLOWED_HOSTS (comma-separated host names). An invalid value throws an error that names the
// variable and never echoes the value.
export function parseAllowedHosts(value: string | undefined): string[] {
  if (!value || value.trim() === "") return [];
  return value.split(",").map((item) => {
    const h = item.trim().toLowerCase();
    if (h.length < 1 || h.length > 253 || !/^[a-z0-9.-]+$/.test(h)) {
      throw new Error("HYSHYS_ALLOWED_HOSTS is invalid");
    }
    return h;
  });
}

// Refuses requests with an unknown Host (DNS rebinding) with 421, and cross-site state-changing requests
// (Origin not an allowed host, or Sec-Fetch-Site: cross-site) with 403. A missing Origin is allowed.
// Registered before the sign-in guard; it adds no CORS headers.
export function registerHostGuard(app: FastifyInstance, extra: string[] = []): void {
  const allowed = new Set([...BUILTIN_HOSTS, ...extra.map(normalize)]);

  const originAllowed = (origin: string): boolean => {
    let url: URL;
    try {
      url = new URL(origin);
    } catch {
      return false;
    }
    return (url.protocol === "http:" || url.protocol === "https:") && allowed.has(hostName(url.host));
  };

  app.addHook("onRequest", async (req, reply) => {
    if (!allowed.has(hostName(req.headers.host))) {
      return reply.code(421).send({ error: "host not allowed" });
    }
    if (!STATE_CHANGING.has(req.method)) return;
    const origin = req.headers.origin;
    const site = req.headers["sec-fetch-site"];
    if ((origin !== undefined && !originAllowed(origin)) || site === "cross-site") {
      return reply.code(403).send({ error: "cross-origin request refused" });
    }
  });
}
