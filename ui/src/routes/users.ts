import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { type Role, USER_COLUMNS, type UserRow, userView, validatePassword, validateRole, validateUsername } from "../auth/accounts.js";
import { hashPassword } from "../auth/password.js";
import { badRequest, conflict, inTransaction, notFound, objectBody, parseId } from "../http.js";

const PATCH_KEYS = new Set(["role", "disabled", "password"]);

// User accounts, admin only (the guard in auth/guard.ts checks the role). Passwords are never returned.
// Guards: the last active admin can not be demoted, disabled or deleted; nobody disables or deletes themselves;
// a changed password, a disabled account or a deleted account ends that user's sessions.
export function registerUsers(app: FastifyInstance, db: DatabaseSync): void {
  const listUsers = db.prepare(`SELECT ${USER_COLUMNS} FROM users ORDER BY id`);
  const countUsers = db.prepare("SELECT COUNT(*) AS n FROM users");
  const findFull = db.prepare(
    "SELECT id, username, password_hash, role, disabled, created_at, last_login_at FROM users WHERE id = ?",
  );
  const findView = db.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`);
  const findByName = db.prepare("SELECT id FROM users WHERE username = ?");
  const otherActiveAdmins = db.prepare(
    "SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0 AND id <> ?",
  );
  const insertUser = db.prepare("INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)");
  const updateRoleDisabled = db.prepare("UPDATE users SET role = ?, disabled = ? WHERE id = ?");
  const updatePassword = db.prepare("UPDATE users SET password_hash = ? WHERE id = ?");
  const dropAllSessions = db.prepare("DELETE FROM user_sessions WHERE user_id = ?");
  const dropOtherSessions = db.prepare("DELETE FROM user_sessions WHERE user_id = ? AND token_hash IS NOT ?");
  const deleteUser = db.prepare("DELETE FROM users WHERE id = ?");

  const countOf = (): number => Number((countUsers.get() as { n: number }).n);
  const otherAdmins = (id: number): number => Number((otherActiveAdmins.get(id) as { n: number }).n);
  const currentTokenHash = (req: { authSession?: { tokenHash: string } }): string | null =>
    req.authSession?.tokenHash ?? null;

  app.get("/api/users", async () => listUsers.all().map((row) => userView(row as unknown as UserRow)));

  // The first admin comes from POST /api/auth/setup, so this refuses while there are no users.
  app.post("/api/users", async (req, reply) => {
    const body = objectBody(req.body);
    const username = validateUsername(body.username);
    const password = validatePassword(body.password);
    const role: Role = validateRole(body.role);
    if (countOf() === 0) throw conflict("create the first admin with setup");
    const hash = await hashPassword(password);

    const view = inTransaction(db, () => {
      if (findByName.get(username) !== undefined) throw conflict("username is already taken");
      const id = Number(insertUser.run(username, hash, role).lastInsertRowid);
      return userView(findView.get(id) as unknown as UserRow);
    });
    reply.code(201);
    return view;
  });

  // Body: any of {role, disabled, password}. Changing the password or disabling ends the user's sessions.
  app.patch<{ Params: { id: string } }>("/api/users/:id", async (req) => {
    const id = parseId(req.params.id);
    const body = objectBody(req.body);
    if (Object.keys(body).some((k) => !PATCH_KEYS.has(k))) {
      throw badRequest("body may only contain role, disabled and password");
    }
    if (Object.keys(body).length === 0) throw badRequest("nothing to change");
    const role = body.role === undefined ? undefined : validateRole(body.role);
    if (body.disabled !== undefined && typeof body.disabled !== "boolean") {
      throw badRequest("disabled must be true or false");
    }
    const password = body.password === undefined ? undefined : validatePassword(body.password);
    const hash = password === undefined ? undefined : await hashPassword(password);
    const actor = req.user?.id;
    const tokenHash = currentTokenHash(req);

    return inTransaction(db, () => {
      const row = findFull.get(id) as unknown as UserRow | undefined;
      if (row === undefined) throw notFound("user not found");
      const nextRole = role ?? row.role;
      const nextDisabled = typeof body.disabled === "boolean" ? body.disabled : row.disabled === 1;

      const wasActiveAdmin = row.role === "admin" && row.disabled === 0;
      const staysActiveAdmin = nextRole === "admin" && !nextDisabled;
      if (wasActiveAdmin && !staysActiveAdmin && otherAdmins(id) === 0) {
        throw conflict(
          nextDisabled ? "the last active admin can not be disabled" : "the last active admin can not be demoted",
        );
      }
      if (nextDisabled && actor === id) throw conflict("you can not disable your own account");

      updateRoleDisabled.run(nextRole, nextDisabled ? 1 : 0, id);
      if (hash !== undefined) {
        updatePassword.run(hash, id);
        // Own password: this session stays. Someone else's: every session of that user ends (the admin's
        // token never belongs to that user, so IS NOT keeps nothing).
        dropOtherSessions.run(id, tokenHash);
      }
      if (nextDisabled) dropAllSessions.run(id);
      return userView(findView.get(id) as unknown as UserRow);
    });
  });

  app.delete<{ Params: { id: string } }>("/api/users/:id", async (req, reply) => {
    const id = parseId(req.params.id);
    inTransaction(db, () => {
      const row = findFull.get(id) as unknown as UserRow | undefined;
      if (row === undefined) throw notFound("user not found");
      if (req.user?.id === id) throw conflict("you can not delete your own account");
      if (row.role === "admin" && row.disabled === 0 && otherAdmins(id) === 0) {
        throw conflict("the last active admin can not be deleted");
      }
      dropAllSessions.run(id);
      deleteUser.run(id);
    });
    return reply.code(204).send();
  });
}
