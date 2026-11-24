import type { FastifyInstance } from "fastify";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { ApiError, notFound } from "../http.js";

// Largest document the API will send. Bigger files answer 413 instead of being read into memory.
export const MAX_DOC_BYTES = 1024 * 1024;

// Documents that are not shown on the docs page.
const EXCLUDED = new Set(["PHASE1_BRIEF.md"]);

export interface DocsDeps {
  // Repository root: README.md and docs/ are read from here.
  root: string;
}

interface DocSource {
  name: string;
  file: string;
}

// The allowlist: README.md as `readme`, and docs/*.md (lowercase file stem as the name). It is built from
// the repository layout on each request, and a request can only pick one of these entries; the name is
// never used to build a path.
function listSources(root: string): DocSource[] {
  const sources: DocSource[] = [];
  const readme = join(root, "README.md");
  if (isFile(readme)) sources.push({ name: "readme", file: readme });

  const dir = join(root, "docs");
  if (existsSync(dir)) {
    for (const file of readdirSync(dir).sort()) {
      if (!file.endsWith(".md") || EXCLUDED.has(file)) continue;
      const full = join(dir, file);
      if (isFile(full)) sources.push({ name: file.slice(0, -3).toLowerCase(), file: full });
    }
  }
  return sources;
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

// Title is the first "# " heading; a document without one is titled with its name.
function titleOf(name: string, markdown: string): string {
  const heading = markdown.split(/\r?\n/).find((line) => line.startsWith("# "));
  return heading ? heading.slice(2).trim() : name;
}

// Reads a document within the size cap. Oversized files answer 413.
export function readCapped(file: string): string {
  if (statSync(file).size > MAX_DOC_BYTES) throw new ApiError(413, "document is larger than 1 MB");
  return readFileSync(file, "utf8");
}

// GET /api/docs lists the documents; GET /api/docs/:name returns one with its markdown.
export function registerDocs(app: FastifyInstance, deps: DocsDeps): void {
  app.get("/api/docs", async () => {
    return listSources(deps.root).map(({ name, file }) => {
      const size = statSync(file).size;
      // A document over the cap is listed under its name; it cannot be read anyway.
      const title = size > MAX_DOC_BYTES ? name : titleOf(name, readFileSync(file, "utf8"));
      return { name, title };
    });
  });

  app.get<{ Params: { name: string } }>("/api/docs/:name", async (req) => {
    const source = listSources(deps.root).find((s) => s.name === req.params.name);
    if (!source) throw notFound("not found");
    const markdown = readCapped(source.file);
    return { name: source.name, title: titleOf(source.name, markdown), markdown };
  });
}
