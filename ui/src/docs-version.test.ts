import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { buildApp } from "./app.js";
import { MAX_DOC_BYTES } from "./routes/docs.js";

const SCHEMA = readFileSync(new URL("../../db/schema.sql", import.meta.url), "utf8");
const UI_VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version as string;

// A repository root with a README, docs (one excluded), an untitled doc and optionally a changelog.
function makeRoot(opts: { changelog?: boolean; oversize?: boolean } = {}): string {
  const root = mkdtempSync(join(tmpdir(), "hyshys-docs-test-"));
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, "README.md"), "# HysHys\n\nThe readme.\n");
  writeFileSync(join(root, "docs", "PERFORMANCE.md"), "Intro text\n\n# Performance notes\n\nNumbers.\n");
  writeFileSync(join(root, "docs", "MODELTEST.md"), "no heading here\n");
  writeFileSync(join(root, "docs", "PHASE1_BRIEF.md"), "# Brief\n");
  if (opts.changelog) writeFileSync(join(root, "CHANGELOG.md"), "# Changelog\n\n## [Unreleased]\n");
  if (opts.oversize) writeFileSync(join(root, "docs", "HUGE.md"), "x".repeat(MAX_DOC_BYTES + 1));
  return root;
}

interface Opts {
  docsRoot?: string;
  env?: Record<string, string | undefined>;
  fetch?: typeof fetch;
  debugUrl?: string;
}

// Fresh temp database per test, schema applied, and the app built with the given options.
async function withApp(fn: (app: FastifyInstance) => Promise<void>, opts: Opts = {}): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "hyshys-ui-test-"));
  const db = new DatabaseSync(join(dir, "test.db"));
  db.exec(SCHEMA);
  const app = buildApp(
    { db, debugUrl: opts.debugUrl ?? "http://127.0.0.1:1", fetch: opts.fetch },
    { docsRoot: opts.docsRoot, env: opts.env ?? {} },
  );
  try {
    await fn(app);
  } finally {
    await app.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const proxyAnswer =
  (body: unknown, status = 200): typeof fetch =>
  (async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })) as typeof fetch;

test("GET /api/docs lists README first and the docs without the brief", async () => {
  const root = makeRoot();
  try {
    await withApp(
      async (app) => {
        const res = await app.inject({ method: "GET", url: "/api/docs" });
        assert.equal(res.statusCode, 200);
        assert.deepEqual(res.json(), [
          { name: "readme", title: "HysHys" },
          { name: "modeltest", title: "modeltest" },
          { name: "performance", title: "Performance notes" },
        ]);
      },
      { docsRoot: root },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("GET /api/docs/:name returns the markdown of an allowlisted document", async () => {
  const root = makeRoot();
  try {
    await withApp(
      async (app) => {
        const readme = await app.inject({ method: "GET", url: "/api/docs/readme" });
        assert.equal(readme.statusCode, 200);
        assert.deepEqual(readme.json(), { name: "readme", title: "HysHys", markdown: "# HysHys\n\nThe readme.\n" });

        const perf = await app.inject({ method: "GET", url: "/api/docs/performance" });
        assert.equal(perf.statusCode, 200);
        assert.equal(perf.json().title, "Performance notes");
      },
      { docsRoot: root },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("unknown, excluded and path-like document names answer 404", async () => {
  const root = makeRoot();
  try {
    await withApp(
      async (app) => {
        for (const name of ["nope", "phase1brief", "PHASE1_BRIEF", "..%2FREADME", "..%2F..%2Fpackage", "%2e%2e%2FREADME"]) {
          const res = await app.inject({ method: "GET", url: `/api/docs/${name}` });
          assert.equal(res.statusCode, 404, name);
          assert.deepEqual(res.json(), { error: "not found" }, name);
        }
      },
      { docsRoot: root },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a document over 1 MB answers 413", async () => {
  const root = makeRoot({ oversize: true });
  try {
    await withApp(
      async (app) => {
        const res = await app.inject({ method: "GET", url: "/api/docs/huge" });
        assert.equal(res.statusCode, 413);
        assert.match(res.json().error, /1 MB/);
      },
      { docsRoot: root },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("GET /api/version reports the UI build and the proxy build", async () => {
  let asked = "";
  const fake = (async (input: string | URL | Request) => {
    asked = String(input);
    return new Response(
      JSON.stringify({ name: "hyshys", version: "0.0.1", commit: "abc1234", built: "2026-11-24T10:00:00Z" }),
      { status: 200 },
    );
  }) as typeof fetch;
  await withApp(
    async (app) => {
      const res = await app.inject({ method: "GET", url: "/api/version" });
      assert.equal(res.statusCode, 200);
      assert.equal(asked, "http://127.0.0.1:8790/version");
      const body = res.json();
      assert.deepEqual(Object.keys(body).sort(), ["proxy", "system", "ui"]);
      assert.deepEqual(body.ui, {
        name: "hyshys-ui",
        version: UI_VERSION,
        commit: "ui5678",
        built: "2026-11-25T08:00:00Z",
        builtSource: "env",
      });
      assert.deepEqual(body.proxy, { name: "hyshys", version: "0.0.1", commit: "abc1234", built: "2026-11-24T10:00:00Z" });
      // Plain settings only: no key, token, password or URL field can appear here.
      assert.deepEqual(Object.keys(body.system).sort(), [
        "db_bytes",
        "debug_addr",
        "live_addr",
        "retention_days",
        "retention_hours",
        "ui_addr",
        "upstream_host",
      ]);
      assert.equal(typeof body.system.db_bytes, "number");
      assert.equal(typeof body.system.upstream_host, "string");
    },
    {
      fetch: fake,
      debugUrl: "http://127.0.0.1:8790/",
      env: { HYSHYS_COMMIT: "ui5678", HYSHYS_BUILT: "2026-11-25T08:00:00Z" },
    },
  );
});

// A directory outside any git checkout: git finds no HEAD there.
function makePlainRoot(): string {
  return mkdtempSync(join(tmpdir(), "hyshys-plain-test-"));
}

test("GET /api/version reads the UI build date from the commit date of HEAD without HYSHYS_BUILT", async () => {
  const root = mkdtempSync(join(tmpdir(), "hyshys-git-test-"));
  try {
    const git = (args: string[]) =>
      execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", ...args], {
        cwd: root,
        env: { ...process.env, GIT_COMMITTER_DATE: "2026-11-20T10:00:00+00:00" },
        stdio: "ignore",
      });
    git(["init", "-q"]);
    git(["commit", "-q", "--allow-empty", "-m", "fixture"]);

    await withApp(
      async (app) => {
        const body = (await app.inject({ method: "GET", url: "/api/version" })).json();
        assert.equal(body.ui.built, "2026-11-20T10:00:00Z");
        assert.equal(body.ui.builtSource, "commit");
      },
      { docsRoot: root, env: {} },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("GET /api/version reads unknown build date and source without HYSHYS_BUILT or git", async () => {
  const root = makePlainRoot();
  try {
    await withApp(
      async (app) => {
        const body = (await app.inject({ method: "GET", url: "/api/version" })).json();
        assert.equal(body.ui.built, "unknown");
        assert.equal(body.ui.builtSource, "unknown");
        assert.equal(body.ui.commit, "unknown");
      },
      { docsRoot: root, env: {} },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("GET /api/version reads unknown for missing proxy fields and a missing commit", async () => {
  const root = makePlainRoot();
  try {
    await withApp(
      async (app) => {
        const res = await app.inject({ method: "GET", url: "/api/version" });
        assert.equal(res.statusCode, 200);
        const body = res.json();
        assert.equal(body.ui.built, "unknown");
        assert.ok(typeof body.ui.commit === "string" && body.ui.commit.length > 0);
        assert.deepEqual(body.proxy, { name: "hyshys", version: "0.0.1", commit: "unknown", built: "unknown" });
      },
      { docsRoot: root, fetch: proxyAnswer({ name: "hyshys", version: "0.0.1" }), env: {} },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("GET /api/version answers proxy null with proxyError when the proxy is down", async () => {
  const down = (async () => {
    throw new TypeError("fetch failed");
  }) as unknown as typeof fetch;
  await withApp(
    async (app) => {
      const res = await app.inject({ method: "GET", url: "/api/version" });
      assert.equal(res.statusCode, 200);
      const body = res.json();
      assert.equal(body.proxy, null);
      assert.equal(body.proxyError, "proxy not reachable");
      assert.equal(body.ui.name, "hyshys-ui");
    },
    { fetch: down, env: { HYSHYS_COMMIT: "ui5678" } },
  );
});

test("GET /api/version treats a proxy error status as not reachable", async () => {
  await withApp(
    async (app) => {
      const res = await app.inject({ method: "GET", url: "/api/version" });
      assert.equal(res.json().proxy, null);
      assert.equal(res.json().proxyError, "proxy not reachable");
    },
    { fetch: proxyAnswer({ error: "boom" }, 500), env: {} },
  );
});

test("GET /api/changelog returns CHANGELOG.md and 404 when it is missing", async () => {
  const withFile = makeRoot({ changelog: true });
  const without = makeRoot();
  try {
    await withApp(
      async (app) => {
        const res = await app.inject({ method: "GET", url: "/api/changelog" });
        assert.equal(res.statusCode, 200);
        assert.equal(res.json().markdown, "# Changelog\n\n## [Unreleased]\n");
      },
      { docsRoot: withFile },
    );
    await withApp(
      async (app) => {
        const res = await app.inject({ method: "GET", url: "/api/changelog" });
        assert.equal(res.statusCode, 404);
        assert.deepEqual(res.json(), { error: "not found" });
      },
      { docsRoot: without },
    );
  } finally {
    rmSync(withFile, { recursive: true, force: true });
    rmSync(without, { recursive: true, force: true });
  }
});
