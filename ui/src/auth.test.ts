import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from "fastify";
import { type AppOptions, buildApp } from "./app.js";

const SCHEMA = readFileSync(new URL("../../db/schema.sql", import.meta.url), "utf8");
const PASSWORD = "correct-horse-1";
const ADMIN = { username: "admin", password: PASSWORD };

interface Env {
  app: FastifyInstance;
  db: DatabaseSync;
}

// Fresh temp database per test, schema applied, one built-in rule so GET /api/rules has content.
async function withEnv(fn: (env: Env) => Promise<void>, logger?: AppOptions["logger"]): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "hyshys-auth-test-"));
  const db = new DatabaseSync(join(dir, "test.db"));
  db.exec(SCHEMA);
  db.exec("INSERT INTO rules (name, kind, pattern, label) VALUES ('Email address', 'builtin', 'email', 'EMAIL')");
  const app = buildApp({ db, debugUrl: "http://127.0.0.1:1" }, { logger });
  try {
    await fn({ app, db });
  } finally {
    await app.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

// Sends a request. Writes carry the X-Requested-With header unless csrf is false.
function call(
  app: FastifyInstance,
  method: InjectOptions["method"],
  url: string,
  opts: { cookie?: string; payload?: unknown; csrf?: boolean; headers?: Record<string, string> } = {},
): Promise<LightMyRequestResponse> {
  const headers: Record<string, string> = { ...opts.headers };
  if (opts.cookie) headers.cookie = opts.cookie;
  if (method !== "GET" && opts.csrf !== false) headers["x-requested-with"] = "hyshys";
  return app.inject({ method, url, headers, payload: opts.payload as InjectOptions["payload"] });
}

// The cookie pair ("hh_session=...") from a Set-Cookie answer.
function sessionCookie(res: LightMyRequestResponse): string {
  const header = res.headers["set-cookie"];
  const line = Array.isArray(header) ? header[0] : header;
  const match = /hh_session=([^;]*)/.exec(line ?? "");
  assert.ok(match && match[1] !== "", "expected a session cookie");
  return `hh_session=${match[1]}`;
}

async function setupAdmin(app: FastifyInstance): Promise<string> {
  const res = await call(app, "POST", "/api/auth/setup", { payload: ADMIN });
  assert.equal(res.statusCode, 201);
  return sessionCookie(res);
}

async function createUser(
  app: FastifyInstance,
  cookie: string,
  username: string,
  role: "admin" | "viewer",
): Promise<number> {
  const res = await call(app, "POST", "/api/users", { cookie, payload: { username, password: PASSWORD, role } });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().id;
}

async function login(app: FastifyInstance, username: string, password = PASSWORD): Promise<string> {
  const res = await call(app, "POST", "/api/auth/login", { payload: { username, password } });
  assert.equal(res.statusCode, 200, res.body);
  return sessionCookie(res);
}

test("zero users: the API is open and status asks for setup", () =>
  withEnv(async ({ app }) => {
    const rules = await call(app, "GET", "/api/rules");
    assert.equal(rules.statusCode, 200);
    const status = await call(app, "GET", "/api/auth/status");
    assert.deepEqual(status.json(), { setup_required: true, user: null });
    // Writes work too, without a header, until the first user exists.
    const write = await call(app, "POST", "/api/rules", {
      csrf: false,
      payload: { name: "Ticket", kind: "regex", pattern: "TK-[0-9]{4}", label: "TICKET" },
    });
    assert.equal(write.statusCode, 201);
  }));

test("setup creates the admin, sets the cookie and turns sign-in on", () =>
  withEnv(async ({ app }) => {
    const res = await call(app, "POST", "/api/auth/setup", { payload: ADMIN });
    assert.equal(res.statusCode, 201);
    assert.deepEqual(res.json(), { user: { id: 1, username: "admin", role: "admin" } });
    const cookie = String(res.headers["set-cookie"]);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
    assert.match(cookie, /Path=\//);
    assert.match(cookie, /Max-Age=604800/);
    assert.doesNotMatch(cookie, /Secure/);

    const second = await call(app, "POST", "/api/auth/setup", { payload: { username: "other", password: PASSWORD } });
    assert.equal(second.statusCode, 409);

    const anon = await call(app, "GET", "/api/rules");
    assert.equal(anon.statusCode, 401);
    assert.deepEqual(anon.json(), { error: "sign in required" });
    assert.equal((await call(app, "GET", "/api/health")).statusCode, 200);
    assert.equal((await call(app, "GET", "/api/auth/status")).json().setup_required, false);

    const signed = await call(app, "GET", "/api/rules", { cookie: sessionCookie(res) });
    assert.equal(signed.statusCode, 200);
  }));

test("setup sets Secure behind https and validates input", () =>
  withEnv(async ({ app }) => {
    const bad = await call(app, "POST", "/api/auth/setup", { payload: { username: "a b", password: PASSWORD } });
    assert.equal(bad.statusCode, 400);
    const short = await call(app, "POST", "/api/auth/setup", { payload: { username: "admin", password: "short" } });
    assert.equal(short.statusCode, 400);
    assert.equal(short.json().error, "password must be 10 to 200 characters");
    const res = await call(app, "POST", "/api/auth/setup", {
      payload: ADMIN,
      headers: { "x-forwarded-proto": "https" },
    });
    assert.match(String(res.headers["set-cookie"]), /; Secure/);
  }));

test("status reports the signed-in user", () =>
  withEnv(async ({ app }) => {
    const cookie = await setupAdmin(app);
    const res = await call(app, "GET", "/api/auth/status", { cookie });
    assert.deepEqual(res.json(), {
      setup_required: false,
      user: { id: 1, username: "admin", role: "admin" },
    });
  }));

test("password hashes use the scrypt format and never reach a response", () =>
  withEnv(async ({ app, db }) => {
    const cookie = await setupAdmin(app);
    const stored = (db.prepare("SELECT password_hash FROM users").get() as { password_hash: string }).password_hash;
    assert.match(stored, /^scrypt\$16384\$8\$1\$[A-Za-z0-9+/]+=*\$[A-Za-z0-9+/]+=*$/);
    const token = cookie.slice("hh_session=".length);
    const bodies = [
      (await call(app, "GET", "/api/users", { cookie })).body,
      (await call(app, "POST", "/api/auth/login", { payload: { username: "admin", password: "wrong-password" } })).body,
      (await call(app, "GET", "/api/auth/status", { cookie })).body,
    ];
    for (const body of bodies) {
      assert.ok(!body.includes(stored), "password hash leaked");
      assert.ok(!body.includes(token), "session token leaked");
      assert.ok(!body.includes(PASSWORD), "password leaked");
    }
  }));

test("login: wrong password, unknown user and disabled user get the same answer", () =>
  withEnv(async ({ app }) => {
    const cookie = await setupAdmin(app);
    await createUser(app, cookie, "viewer1", "viewer");
    const disabledId = await createUser(app, cookie, "ghost", "viewer");
    await call(app, "PATCH", `/api/users/${disabledId}`, { cookie, payload: { disabled: true } });

    const wrong = await call(app, "POST", "/api/auth/login", { payload: { username: "viewer1", password: "nope-nope-nope" } });
    const unknown = await call(app, "POST", "/api/auth/login", { payload: { username: "nobody", password: PASSWORD } });
    const disabled = await call(app, "POST", "/api/auth/login", { payload: { username: "ghost", password: PASSWORD } });
    for (const res of [wrong, unknown, disabled]) {
      assert.equal(res.statusCode, 401);
      assert.deepEqual(res.json(), { error: "invalid username or password" });
    }
  }));

test("login succeeds case-insensitively, stamps last_login_at and sets the cookie", () =>
  withEnv(async ({ app, db }) => {
    await setupAdmin(app);
    const res = await call(app, "POST", "/api/auth/login", { payload: { username: "ADMIN", password: PASSWORD } });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { user: { id: 1, username: "admin", role: "admin" } });
    assert.match(String(res.headers["set-cookie"]), /hh_session=/);
    const row = db.prepare("SELECT last_login_at FROM users WHERE id = 1").get() as { last_login_at: string | null };
    assert.notEqual(row.last_login_at, null);
  }));

test("login body must carry username and password", () =>
  withEnv(async ({ app }) => {
    await setupAdmin(app);
    const res = await call(app, "POST", "/api/auth/login", { payload: { username: "admin" } });
    assert.equal(res.statusCode, 400);
  }));

test("five failures lock the name for a minute, even for the right password", () =>
  withEnv(async ({ app }) => {
    const cookie = await setupAdmin(app);
    await createUser(app, cookie, "locked", "viewer");
    for (let i = 0; i < 5; i++) {
      const res = await call(app, "POST", "/api/auth/login", { payload: { username: "locked", password: "wrong-wrong" } });
      assert.equal(res.statusCode, 401);
    }
    const blocked = await call(app, "POST", "/api/auth/login", { payload: { username: "locked", password: PASSWORD } });
    assert.equal(blocked.statusCode, 429);
    assert.deepEqual(blocked.json(), { error: "too many attempts, try again later" });
    // Other names are not affected.
    const other = await call(app, "POST", "/api/auth/login", { payload: { username: ADMIN.username, password: PASSWORD } });
    assert.equal(other.statusCode, 200);
  }));

test("logout ends the session and clears the cookie", () =>
  withEnv(async ({ app }) => {
    const cookie = await setupAdmin(app);
    const res = await call(app, "POST", "/api/auth/logout", { cookie });
    assert.equal(res.statusCode, 204);
    assert.match(String(res.headers["set-cookie"]), /hh_session=;.*Max-Age=0/);
    const after = await call(app, "GET", "/api/rules", { cookie });
    assert.equal(after.statusCode, 401);
  }));

test("an expired session is 401", () =>
  withEnv(async ({ app, db }) => {
    const cookie = await setupAdmin(app);
    db.exec("UPDATE user_sessions SET expires_at = '2020-01-01 00:00:00'");
    const res = await call(app, "GET", "/api/rules", { cookie });
    assert.equal(res.statusCode, 401);
  }));

test("a cookie-authenticated write without X-Requested-With is 403", () =>
  withEnv(async ({ app }) => {
    const cookie = await setupAdmin(app);
    const res = await call(app, "POST", "/api/rules", {
      cookie,
      csrf: false,
      payload: { name: "Ticket", kind: "regex", pattern: "TK-[0-9]{4}", label: "TICKET" },
    });
    assert.equal(res.statusCode, 403);
    assert.deepEqual(res.json(), { error: "missing request header" });
  }));

test("viewer: reads work, writes are 403, logout and own password work", () =>
  withEnv(async ({ app }) => {
    const admin = await setupAdmin(app);
    await createUser(app, admin, "watcher", "viewer");
    const viewer = await login(app, "watcher");

    assert.equal((await call(app, "GET", "/api/rules", { cookie: viewer })).statusCode, 200);
    const denied = await call(app, "POST", "/api/rules", {
      cookie: viewer,
      payload: { name: "Ticket", kind: "regex", pattern: "TK-[0-9]{4}", label: "TICKET" },
    });
    assert.equal(denied.statusCode, 403);
    assert.deepEqual(denied.json(), { error: "not allowed for your role" });
    assert.equal((await call(app, "DELETE", "/api/rules/1", { cookie: viewer })).statusCode, 403);
    assert.equal((await call(app, "GET", "/api/users", { cookie: viewer })).statusCode, 403);

    const changed = await call(app, "POST", "/api/auth/password", {
      cookie: viewer,
      payload: { current: PASSWORD, new: "another-pass-2" },
    });
    assert.equal(changed.statusCode, 204);
    const loggedOut = await call(app, "POST", "/api/auth/logout", { cookie: viewer });
    assert.equal(loggedOut.statusCode, 204);
  }));

test("own password change ends the other sessions of that user only", () =>
  withEnv(async ({ app }) => {
    const admin = await setupAdmin(app);
    await createUser(app, admin, "pair", "viewer");
    const first = await login(app, "pair");
    const second = await login(app, "pair");

    const res = await call(app, "POST", "/api/auth/password", {
      cookie: first,
      payload: { current: PASSWORD, new: "brand-new-pass" },
    });
    assert.equal(res.statusCode, 204);
    assert.equal((await call(app, "GET", "/api/rules", { cookie: second })).statusCode, 401);
    assert.equal((await call(app, "GET", "/api/rules", { cookie: first })).statusCode, 200);
    assert.equal((await call(app, "GET", "/api/rules", { cookie: admin })).statusCode, 200);
    await login(app, "pair", "brand-new-pass");
  }));

test("password change checks the current password and validates the new one", () =>
  withEnv(async ({ app }) => {
    const cookie = await setupAdmin(app);
    const wrong = await call(app, "POST", "/api/auth/password", {
      cookie,
      payload: { current: "not-the-one", new: "brand-new-pass" },
    });
    assert.equal(wrong.statusCode, 400);
    const short = await call(app, "POST", "/api/auth/password", {
      cookie,
      payload: { current: PASSWORD, new: "short" },
    });
    assert.equal(short.statusCode, 400);
  }));

test("admin resets another password: their sessions end", () =>
  withEnv(async ({ app }) => {
    const admin = await setupAdmin(app);
    const id = await createUser(app, admin, "reset-me", "viewer");
    const victim = await login(app, "reset-me");
    const res = await call(app, "PATCH", `/api/users/${id}`, {
      cookie: admin,
      payload: { password: "reset-by-admin" },
    });
    assert.equal(res.statusCode, 200);
    assert.equal((await call(app, "GET", "/api/rules", { cookie: victim })).statusCode, 401);
    await login(app, "reset-me", "reset-by-admin");
  }));

test("a disabled user's session stops at once and the user can not sign in", () =>
  withEnv(async ({ app }) => {
    const admin = await setupAdmin(app);
    const id = await createUser(app, admin, "soon-off", "viewer");
    const session = await login(app, "soon-off");
    const res = await call(app, "PATCH", `/api/users/${id}`, { cookie: admin, payload: { disabled: true } });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().disabled, true);
    assert.equal((await call(app, "GET", "/api/rules", { cookie: session })).statusCode, 401);
    const again = await call(app, "POST", "/api/auth/login", { payload: { username: "soon-off", password: PASSWORD } });
    assert.equal(again.statusCode, 401);
  }));

test("the last active admin can not be demoted, disabled or deleted", () =>
  withEnv(async ({ app }) => {
    const admin = await setupAdmin(app);
    await createUser(app, admin, "helper", "viewer");
    const demote = await call(app, "PATCH", "/api/users/1", { cookie: admin, payload: { role: "viewer" } });
    assert.equal(demote.statusCode, 409);
    assert.match(demote.json().error, /last active admin/);

    // A second admin makes the first one removable.
    const second = await createUser(app, admin, "boss", "admin");
    const bossCookie = await login(app, "boss");
    const demoted = await call(app, "PATCH", "/api/users/1", { cookie: bossCookie, payload: { role: "viewer" } });
    assert.equal(demoted.statusCode, 200);
    assert.equal(demoted.json().role, "viewer");

    // The remaining active admin is the one signed in; disabling or deleting them is refused.
    const lastOff = await call(app, "PATCH", `/api/users/${second}`, { cookie: bossCookie, payload: { disabled: true } });
    assert.equal(lastOff.statusCode, 409);
    const lastGone = await call(app, "DELETE", `/api/users/${second}`, { cookie: bossCookie });
    assert.equal(lastGone.statusCode, 409);
  }));

test("an admin can not delete or disable themselves", () =>
  withEnv(async ({ app }) => {
    const admin = await setupAdmin(app);
    const second = await createUser(app, admin, "twin", "admin");
    const cookie2 = await login(app, "twin");
    const selfDelete = await call(app, "DELETE", `/api/users/${second}`, { cookie: cookie2 });
    assert.equal(selfDelete.statusCode, 409);
    const selfOff = await call(app, "PATCH", `/api/users/${second}`, { cookie: cookie2, payload: { disabled: true } });
    assert.equal(selfOff.statusCode, 409);
    const removed = await call(app, "DELETE", `/api/users/${second}`, { cookie: admin });
    assert.equal(removed.statusCode, 204);
    assert.equal((await call(app, "GET", "/api/rules", { cookie: cookie2 })).statusCode, 401);
  }));

test("user accounts: duplicate names are 409, validation is 400, listing is admin only", () =>
  withEnv(async ({ app }) => {
    const admin = await setupAdmin(app);
    const dup = await call(app, "POST", "/api/users", {
      cookie: admin,
      payload: { username: "Admin", password: PASSWORD, role: "viewer" },
    });
    assert.equal(dup.statusCode, 409);
    const badRole = await call(app, "POST", "/api/users", {
      cookie: admin,
      payload: { username: "x1", password: PASSWORD, role: "root" },
    });
    assert.equal(badRole.statusCode, 400);
    const badName = await call(app, "POST", "/api/users", {
      cookie: admin,
      payload: { username: "bad name!", password: PASSWORD, role: "viewer" },
    });
    assert.equal(badName.statusCode, 400);
    const list = await call(app, "GET", "/api/users", { cookie: admin });
    assert.equal(list.statusCode, 200);
    assert.deepEqual(Object.keys(list.json()[0]).sort(), [
      "created_at",
      "disabled",
      "id",
      "last_login_at",
      "role",
      "username",
    ]);
    assert.equal((await call(app, "PATCH", "/api/users/1", { cookie: admin, payload: {} })).statusCode, 400);
    assert.equal(
      (await call(app, "PATCH", "/api/users/1", { cookie: admin, payload: { username: "renamed" } })).statusCode,
      400,
    );
    assert.equal((await call(app, "DELETE", "/api/users/99", { cookie: admin })).statusCode, 404);
  }));

test("with users in place, the first-user path is refused and sessions are required for the users API", () =>
  withEnv(async ({ app }) => {
    await setupAdmin(app);
    const anon = await call(app, "GET", "/api/users");
    assert.equal(anon.statusCode, 401);
    const bare = await call(app, "POST", "/api/users", {
      csrf: false,
      payload: { username: "x", password: PASSWORD, role: "admin" },
    });
    assert.equal(bare.statusCode, 401);
  }));

test("deleting a user removes their sessions", () =>
  withEnv(async ({ app, db }) => {
    const admin = await setupAdmin(app);
    const id = await createUser(app, admin, "gone", "viewer");
    await login(app, "gone");
    const res = await call(app, "DELETE", `/api/users/${id}`, { cookie: admin });
    assert.equal(res.statusCode, 204);
    const left = db.prepare("SELECT COUNT(*) AS n FROM user_sessions WHERE user_id = ?").get(id) as { n: number };
    assert.equal(Number(left.n), 0);
  }));

// The hash and the tokens never appear in any response, error body or log line. Runs the calls that
// log or answer with errors (400, 401, 403, 409) and checks every captured byte.
test("secrets stay out of response bodies, error bodies and the log", async () => {
  const logLines: string[] = [];
  const stream = { write: (chunk: string) => void logLines.push(chunk) };
  await withEnv(
    async ({ app, db }) => {
      const bodies: string[] = [];
      const errors: LightMyRequestResponse[] = [];
      const keep = (res: LightMyRequestResponse): LightMyRequestResponse => {
        bodies.push(res.body);
        if (res.statusCode >= 400) errors.push(res);
        return res;
      };
      const tokens: string[] = [];
      const track = (res: LightMyRequestResponse): LightMyRequestResponse => {
        tokens.push(sessionCookie(res).slice("hh_session=".length));
        return keep(res);
      };

      const setup = track(await call(app, "POST", "/api/auth/setup", { payload: ADMIN }));
      assert.equal(setup.statusCode, 201);
      const adminCookie = sessionCookie(setup);
      const stored = (db.prepare("SELECT password_hash FROM users WHERE id = 1").get() as { password_hash: string })
        .password_hash;

      keep(await call(app, "POST", "/api/auth/setup", { payload: ADMIN })); // 409
      keep(await call(app, "POST", "/api/auth/login", { payload: { username: "admin", password: "wrong-password" } })); // 401
      const good = track(await call(app, "POST", "/api/auth/login", { payload: ADMIN })); // 200
      assert.equal(good.statusCode, 200);
      keep(await call(app, "POST", "/api/auth/login", { payload: { username: "admin" } })); // 400
      keep(await call(app, "GET", "/api/users", { cookie: adminCookie })); // 200
      keep(await call(app, "GET", "/api/rules")); // 401, no session

      const created = keep(
        await call(app, "POST", "/api/users", {
          cookie: adminCookie,
          payload: { username: "watcher", password: PASSWORD, role: "viewer" },
        }),
      );
      assert.equal(created.statusCode, 201);
      const viewer = track(await call(app, "POST", "/api/auth/login", { payload: { username: "watcher", password: PASSWORD } }));
      const viewerCookie = sessionCookie(viewer);
      keep(
        await call(app, "POST", "/api/rules", {
          cookie: viewerCookie,
          payload: { name: "Ticket", kind: "regex", pattern: "TK-[0-9]{4}", label: "TICKET" },
        }),
      ); // 403, viewer write

      keep(
        await call(app, "POST", "/api/auth/password", {
          cookie: adminCookie,
          payload: { current: "not-the-one", new: "brand-new-pass" },
        }),
      ); // 400, failing current

      const secrets = [PASSWORD, "wrong-password", "not-the-one", "brand-new-pass", stored, "hh_session=", ...tokens];
      const log = logLines.join("");
      assert.ok(log.includes("incoming request"), "the logger must be capturing output for this test to mean anything");
      for (const secret of secrets) {
        assert.ok(!log.includes(secret), "a secret reached the log");
        for (const body of bodies) assert.ok(!body.includes(secret), "a secret reached a response body");
      }
      const statuses = new Set(errors.map((res) => res.statusCode));
      for (const code of [400, 401, 403, 409]) assert.ok(statuses.has(code), `expected a ${code} answer`);
      for (const res of errors) {
        for (const secret of secrets) assert.ok(!res.body.includes(secret), "a secret reached an error body");
      }
    },
    { level: "debug", stream },
  );
});
