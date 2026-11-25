import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { type UserRow, authUser, validatePassword, validateUsername } from "../auth/accounts.js";
import { LoginLimiter } from "../auth/login-limit.js";
import { dummyHash, hashPassword, verifyPassword } from "../auth/password.js";
import { clearSessionCookie, createSession, setSessionCookie } from "../auth/session.js";
import { ApiError, badRequest, conflict, inTransaction, objectBody } from "../http.js";

const INVALID_LOGIN = "invalid username or password";
const TOO_MANY = "too many attempts, try again later";
const SETUP_DONE = "setup is already done: users exist";

// Sign-in routes: status, first-user setup, login, logout and changing one's own password.
export function registerAuth(app: FastifyInstance, db: DatabaseSync): void {
  const limiter = new LoginLimiter();
  const countUsers = db.prepare("SELECT COUNT(*) AS n FROM users");
  const findByName = db.prepare(
    "SELECT id, username, password_hash, role, disabled, created_at, last_login_at FROM users WHERE username = ?",
  );
  const findById = db.prepare(
    "SELECT id, username, password_hash, role, disabled, created_at, last_login_at FROM users WHERE id = ?",
  );
  const insertAdmin = db.prepare("INSERT INTO users (username, password_hash, role) VALUES (?, ?, 'admin')");
  const stampLogin = db.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?");
  const dropSession = db.prepare("DELETE FROM user_sessions WHERE token_hash = ?");
  const setPassword = db.prepare("UPDATE users SET password_hash = ? WHERE id = ?");
  // Keeps the session that made the change (IS NOT also works when the value is NULL).
  const dropOtherSessions = db.prepare("DELETE FROM user_sessions WHERE user_id = ? AND token_hash IS NOT ?");

  const userCount = (): number => Number((countUsers.get() as { n: number }).n);

  app.get("/api/auth/status", async (req) => ({
    setup_required: userCount() === 0,
    user: req.user ? authUser(req.user) : null,
  }));

  // Creates the first admin, signs them in, and turns sign-in on. Refused once any user exists.
  app.post("/api/auth/setup", async (req, reply) => {
    const body = objectBody(req.body);
    const username = validateUsername(body.username);
    const password = validatePassword(body.password);
    if (userCount() > 0) throw conflict(SETUP_DONE);
    const hash = await hashPassword(password);

    const result = inTransaction(db, () => {
      if (userCount() > 0) throw conflict(SETUP_DONE);
      const id = Number(insertAdmin.run(username, hash).lastInsertRowid);
      const row = findById.get(id) as unknown as UserRow;
      return { user: authUser(row), token: createSession(db, id) };
    });
    setSessionCookie(req, reply, result.token);
    reply.code(201);
    return { user: result.user };
  });

  // Wrong username, wrong password and a disabled account get the same answer, and take about the same time.
  app.post("/api/auth/login", async (req, reply) => {
    const body = objectBody(req.body);
    if (typeof body.username !== "string" || typeof body.password !== "string") {
      throw badRequest("username and password are required");
    }
    const key = body.username.toLowerCase();
    if (limiter.isLocked(key)) return reply.code(429).send({ error: TOO_MANY });

    const row = findByName.get(body.username) as unknown as UserRow | undefined;
    const matches = await verifyPassword(body.password, row ? row.password_hash : await dummyHash());
    if (row === undefined || row.disabled === 1 || !matches) {
      limiter.recordFailure(key);
      return reply.code(401).send({ error: INVALID_LOGIN });
    }

    limiter.recordSuccess(key);
    const token = inTransaction(db, () => {
      stampLogin.run(row.id);
      return createSession(db, row.id);
    });
    setSessionCookie(req, reply, token);
    return { user: authUser(row) };
  });

  app.post("/api/auth/logout", async (req, reply) => {
    if (req.authSession) dropSession.run(req.authSession.tokenHash);
    clearSessionCookie(req, reply);
    return reply.code(204).send();
  });

  // Any signed-in user changes their own password. Other sessions of the user end; this one stays.
  app.post("/api/auth/password", async (req, reply) => {
    if (!req.user || !req.authSession) throw new ApiError(401, "sign in required");
    const body = objectBody(req.body);
    if (typeof body.current !== "string") throw badRequest("current must be the current password");
    const next = validatePassword(body.new);
    const row = findById.get(req.user.id) as unknown as UserRow | undefined;
    if (row === undefined) throw new ApiError(401, "sign in required");
    if (!(await verifyPassword(body.current, row.password_hash))) {
      throw badRequest("current password is not correct");
    }
    const hash = await hashPassword(next);
    inTransaction(db, () => {
      setPassword.run(hash, row.id);
      dropOtherSessions.run(row.id, req.authSession?.tokenHash ?? null);
    });
    return reply.code(204).send();
  });
}
