// Sign-in guard for the admin API: an onRequest hook on /api/* (static files and the SPA stay public).
// With no users in the database the API is open and req.user stays undefined (see README "Admin sign-in").
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { type AuthUser, authUser } from "./accounts.js";
import { hashToken, readCookie, SESSION_COOKIE } from "./session.js";

declare module "fastify" {
  interface FastifyRequest {
    user?: AuthUser; // set when the request carries a valid session
    authSession?: { tokenHash: string }; // the session that authenticated the request, for logout and password change
  }
}

// Answered without a session, even when users exist. Keys are "METHOD /path"; HEAD counts as GET.
const OPEN = new Set(["GET /api/health", "GET /api/auth/status", "POST /api/auth/login", "POST /api/auth/setup"]);
// What a viewer may send besides GET and HEAD.
const VIEWER_WRITES = new Set(["POST /api/auth/logout", "POST /api/auth/password", "POST /api/testlab/preview"]);
// Test lab calls that need an admin even though truth is a GET.
const ADMIN_TESTLAB = /^(POST \/api\/testlab\/cases\/[^/]+\/start|POST \/api\/testlab\/stop|GET \/api\/testlab\/truth)\/?$/;

interface SessionRow {
  token_hash: string;
  id: number;
  username: string;
  role: string;
}

export function registerAuthGuard(app: FastifyInstance, db: DatabaseSync): void {
  const userCount = db.prepare("SELECT COUNT(*) AS n FROM users");
  // Expired sessions and disabled users match nothing, so they count as signed out at once.
  const findSession = db.prepare(`
    SELECT s.token_hash AS token_hash, u.id AS id, u.username AS username, u.role AS role
    FROM user_sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND u.disabled = 0 AND s.expires_at > datetime('now')`);
  // last_seen_at is written at most once a minute per session.
  const touchSession = db.prepare(`
    UPDATE user_sessions SET last_seen_at = datetime('now')
    WHERE token_hash = ? AND (last_seen_at IS NULL OR last_seen_at <= datetime('now', '-1 minute'))`);

  // Sets req.user and req.authSession when the cookie holds a live session. Returns whether it did.
  function resolveSession(req: FastifyRequest): boolean {
    const token = readCookie(req.headers.cookie, SESSION_COOKIE);
    if (token === undefined) return false;
    const tokenHash = hashToken(token);
    const row = findSession.get(tokenHash) as SessionRow | undefined;
    if (row === undefined) return false;
    touchSession.run(tokenHash);
    req.user = authUser(row);
    req.authSession = { tokenHash };
    return true;
  }

  app.addHook("onRequest", async (req, reply) => {
    const path = req.url.split("?")[0];
    if (!path.startsWith("/api/")) return;
    // Rollout rule: no users, no sign-in.
    if ((userCount.get() as { n: number }).n === 0) return;

    const method = req.method === "HEAD" ? "GET" : req.method;
    resolveSession(req);
    if (OPEN.has(`${method} ${path}`)) return;
    if (req.user === undefined) return reply.code(401).send({ error: "sign in required" });

    // A cookie alone is not enough to change something: the page must also send this header (CSRF second layer).
    if (method !== "GET" && req.headers["x-requested-with"] !== "hyshys") {
      return reply.code(403).send({ error: "missing request header" });
    }
    const isUsersPath = path === "/api/users" || path.startsWith("/api/users/");
    if (req.user.role !== "admin" && isUsersPath) return reply.code(403).send({ error: "not allowed for your role" });
    // Test lab: running a job and reading its truth file (generated values) is for admins; preview is a dry run.
    if (req.user.role !== "admin" && ADMIN_TESTLAB.test(`${method} ${path}`)) {
      return reply.code(403).send({ error: "not allowed for your role" });
    }
    // Configuration export and import are admin only (the export lists every rule, route and test case).
    if (req.user.role !== "admin" && path.startsWith("/api/config/")) {
      return reply.code(403).send({ error: "not allowed for your role" });
    }
    if (req.user.role === "viewer" && method !== "GET" && !VIEWER_WRITES.has(`${method} ${path}`)) {
      return reply.code(403).send({ error: "not allowed for your role" });
    }
  });
}
