import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildApp } from "./app.js";
import { MAX_LICENSE_ENTRIES, parseGoMod } from "./routes/licenses.js";

const SCHEMA = readFileSync(new URL("../../db/schema.sql", import.meta.url), "utf8");

// A repository root with the two lockfiles and go.mod, all written from the given fixtures.
function makeRoot(files: { uiLock?: unknown; webLock?: unknown; goMod?: string }): string {
  const root = mkdtempSync(join(tmpdir(), "hyshys-licenses-test-"));
  mkdirSync(join(root, "ui", "web"), { recursive: true });
  if (files.uiLock !== undefined) writeFileSync(join(root, "ui", "package-lock.json"), JSON.stringify(files.uiLock));
  if (files.webLock !== undefined) writeFileSync(join(root, "ui", "web", "package-lock.json"), JSON.stringify(files.webLock));
  if (files.goMod !== undefined) writeFileSync(join(root, "go.mod"), files.goMod);
  return root;
}

// The route reads the files on each request; the database is only needed to build the app.
async function getLicenses(root: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const db = new DatabaseSync(":memory:");
  db.exec(SCHEMA);
  const app = buildApp({ db, debugUrl: "http://127.0.0.1:1" }, { docsRoot: root, env: {} });
  try {
    const res = await app.inject({ method: "GET", url: "/api/licenses" });
    return { status: res.statusCode, body: res.json() };
  } finally {
    await app.close();
    db.close();
  }
}

const UI_LOCK = {
  name: "hyshys-ui",
  lockfileVersion: 3,
  packages: {
    "": { name: "hyshys-ui", version: "0.0.1", license: "MIT" },
    "node_modules/fastify": { version: "5.1.0", license: "MIT" },
    "node_modules/dev-tool": { version: "1.0.0", license: "MIT", dev: true },
    "node_modules/no-license": { version: "2.0.0" },
    "node_modules/obj-license": { version: "0.1.0", license: { type: "Apache-2.0", url: "https://example.com" } },
    "node_modules/shared": { version: "1.0.0", license: "ISC" },
    "node_modules/a/node_modules/nested": { version: "3.0.0", license: "BSD-3-Clause" },
  },
};

const WEB_LOCK = {
  name: "hyshys-web",
  lockfileVersion: 3,
  packages: {
    "": { name: "hyshys-web", version: "0.0.1", license: "MIT" },
    "node_modules/react": { version: "18.3.1", license: "MIT" },
    "node_modules/dev-web": { version: "9.0.0", license: "MIT", dev: true },
    "node_modules/shared": { version: "1.0.0", license: "ISC" },
    "node_modules/shared-next": { version: "2.0.0", license: "ISC" },
  },
};

const GO_MOD = `module example.com/hyshys

go 1.22

require (
	github.com/a/one v1.2.3
	github.com/b/two v0.1.0 // indirect
)

require github.com/c/three v4.5.6
`;

test("GET /api/licenses lists npm packages without dev ones, with licences and scopes", async () => {
  const root = makeRoot({ uiLock: UI_LOCK, webLock: WEB_LOCK, goMod: GO_MOD });
  try {
    const { status, body } = await getLicenses(root);
    assert.equal(status, 200);
    assert.deepEqual(body.npm, [
      { name: "fastify", version: "5.1.0", license: "MIT", scope: "ui" },
      { name: "nested", version: "3.0.0", license: "BSD-3-Clause", scope: "ui" },
      { name: "no-license", version: "2.0.0", license: "unknown", scope: "ui" },
      { name: "obj-license", version: "0.1.0", license: "Apache-2.0", scope: "ui" },
      { name: "react", version: "18.3.1", license: "MIT", scope: "web" },
      { name: "shared", version: "1.0.0", license: "ISC", scope: "ui, web" },
      { name: "shared-next", version: "2.0.0", license: "ISC", scope: "web" },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("GET /api/licenses counts npm licences, most common first", async () => {
  const root = makeRoot({ uiLock: UI_LOCK, webLock: WEB_LOCK, goMod: GO_MOD });
  try {
    const { body } = await getLicenses(root);
    assert.deepEqual(body.summary, [
      { license: "ISC", count: 2 },
      { license: "MIT", count: 2 },
      { license: "Apache-2.0", count: 1 },
      { license: "BSD-3-Clause", count: 1 },
      { license: "unknown", count: 1 },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("GET /api/licenses lists go.mod requirements sorted by name, marking indirect ones", async () => {
  const root = makeRoot({ uiLock: UI_LOCK, webLock: WEB_LOCK, goMod: GO_MOD });
  try {
    const { body } = await getLicenses(root);
    assert.deepEqual(body.go, [
      { name: "github.com/a/one", version: "v1.2.3", indirect: false },
      { name: "github.com/b/two", version: "v0.1.0", indirect: true },
      { name: "github.com/c/three", version: "v4.5.6", indirect: false },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("GET /api/licenses answers empty lists when the sources are missing", async () => {
  const root = makeRoot({});
  try {
    const { status, body } = await getLicenses(root);
    assert.equal(status, 200);
    assert.deepEqual(body, { npm: [], go: [], summary: [] });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("GET /api/licenses caps the list at 2000 entries, npm first", async () => {
  const packages: Record<string, unknown> = {};
  for (let i = 0; i < MAX_LICENSE_ENTRIES - 2; i++) {
    packages[`node_modules/pkg-${String(i).padStart(4, "0")}`] = { version: "1.0.0", license: "MIT" };
  }
  const goLines = Array.from({ length: 5 }, (_, i) => `\tgithub.com/x/mod${i} v1.0.${i}`).join("\n");
  const root = makeRoot({
    uiLock: { packages },
    goMod: `require (\n${goLines}\n)\n`,
  });
  try {
    const { body } = await getLicenses(root);
    const npm = body.npm as unknown[];
    const go = body.go as unknown[];
    assert.equal(npm.length, MAX_LICENSE_ENTRIES - 2);
    assert.equal(go.length, 2);
    assert.equal(npm.length + go.length, MAX_LICENSE_ENTRIES);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("parseGoMod reads block and one-line requires and ignores other directives", () => {
  assert.deepEqual(parseGoMod("module x\n\ngo 1.22\n\nreplace a => b v1.0.0\n"), []);
  assert.deepEqual(parseGoMod("require a.example/x v1.0.0 // indirect\n"), [
    { name: "a.example/x", version: "v1.0.0", indirect: true },
  ]);
});
