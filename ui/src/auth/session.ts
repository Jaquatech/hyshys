// Sessions: random tokens in the cookie hh_session, only their SHA-256 hex in user_sessions. Cookies are written and
// read by hand (no cookie package).
import { createHash, randomBytes } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { DatabaseSync } from "node:sqlite";

export const SESSION_COOKIE = "hh_session";
const SESSION_DAYS = 7;
const SESSION_MAX_AGE = SESSION_DAYS * 24 * 60 * 60;

export function newSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// Value of one cookie from a Cookie header, or undefined. Only the first cookie with that name is used.
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0 || part.slice(0, eq).trim() !== name) continue;
    const value = part.slice(eq + 1).trim();
    return value === "" ? undefined : value;
  }
  return undefined;
}

// Secure is added when the browser talked to us over https (directly or through a proxy that says so).
function isSecure(req: FastifyRequest): boolean {
  const forwarded = req.headers["x-forwarded-proto"];
  const first = typeof forwarded === "string" ? forwarded.split(",")[0].trim().toLowerCase() : "";
  return req.protocol === "https" || first === "https";
}

function cookieText(req: FastifyRequest, value: string, maxAge: number): string {
  const parts = [`${SESSION_COOKIE}=${value}`, "HttpOnly", "SameSite=Strict", "Path=/", `Max-Age=${maxAge}`];
  if (isSecure(req)) parts.push("Secure");
  return parts.join("; ");
}

export function setSessionCookie(req: FastifyRequest, reply: FastifyReply, token: string): void {
  reply.header("set-cookie", cookieText(req, token, SESSION_MAX_AGE));
}

export function clearSessionCookie(req: FastifyRequest, reply: FastifyReply): void {
  reply.header("set-cookie", cookieText(req, "", 0));
}

// Inserts a session for a user (inside the caller's transaction) and returns its token. It expires in 7 days.
export function createSession(db: DatabaseSync, userId: number): string {
  const token = newSessionToken();
  db.prepare("INSERT INTO user_sessions (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now', ?))").run(
    hashToken(token),
    userId,
    `+${SESSION_DAYS} days`,
  );
  return token;
}
