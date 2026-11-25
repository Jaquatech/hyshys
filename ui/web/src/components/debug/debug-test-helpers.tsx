// Shared fixtures for the Debug page tests: a fetch router keyed by method and path, and a render with a router.
import { render } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { vi } from "vitest";
import { DebugPage } from "@/pages/DebugPage";

export const sqliteTs = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");

// Newest run: parsed JSON columns with one email match that has its original value.
export const emailRun = {
  id: 2,
  ts: sqliteTs(Date.now() - 2 * 60_000),
  client: "claude-code",
  model: "claude-sonnet",
  original: { messages: [{ role: "user", content: "Mail anna@example.com" }] },
  cleaned: { messages: [{ role: "user", content: "Mail <EMAIL_1>" }] },
  matches: [
    {
      message: 0,
      rule_name: "email",
      label: "EMAIL",
      placeholder: "<EMAIL_1>",
      start: 5,
      end: 21,
      part: null,
      value: "anna@example.com",
    },
  ],
};

// An old run: raw string columns, no matches.
export const rawRun = {
  id: 1,
  ts: sqliteTs(Date.now() - 3_600_000),
  client: null,
  model: "gpt-old",
  original: "not json {",
  cleaned: "not json {",
  matches: "[]",
};

// A run stored before match values were recorded: one match without `value`.
export const legacyRun = {
  id: 3,
  ts: sqliteTs(Date.now() - 4 * 60_000),
  client: "codex",
  model: "gpt-4o",
  original: { messages: [{ role: "user", content: "Call 555-0100" }] },
  cleaned: { messages: [{ role: "user", content: "Call <PHONE_1>" }] },
  matches: [{ message: 0, rule_name: "phone", label: "PHONE", placeholder: "<PHONE_1>", start: 5, end: 13, part: null }],
};

export function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

export interface RouteAnswers {
  // Answers GET /api/debug; the URL carries the query under test.
  runs?: (url: URL) => unknown;
  filters?: unknown;
  // Answers GET /api/version; without it the call fails (404), as on an admin API that is not reachable.
  version?: unknown;
}

// Routes the admin API by method and path. Clear answers {deleted: 2}; unknown paths answer 404.
export function stubApi(answers: RouteAnswers = {}) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, "http://local");
    const method = init?.method ?? "GET";
    if (url.pathname === "/api/debug" && method === "DELETE") return respond({ deleted: 2 });
    if (url.pathname === "/api/debug" && method === "GET") {
      return respond(answers.runs ? answers.runs(url) : { items: [], next_before: null });
    }
    if (url.pathname === "/api/filters" && method === "GET") {
      return respond(answers.filters ?? { clients: [], models: [], upstreams: [] });
    }
    if (url.pathname === "/api/version" && method === "GET" && answers.version !== undefined) {
      return respond(answers.version);
    }
    return respond({ error: "not found" }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

// The GET calls to /api/debug, as URLs.
export function debugUrls(fetchMock: { mock: { calls: unknown[][] } }): URL[] {
  return fetchMock.mock.calls
    .filter((call) => ((call[1] as RequestInit | undefined)?.method ?? "GET") === "GET")
    .map((call) => new URL(String(call[0]), "http://local"))
    .filter((url) => url.pathname === "/api/debug");
}

// Shows the current location's query string, so tests can check the URL state.
function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location-search">{location.search}</output>;
}

export function renderDebugPage(url = "/debug") {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <DebugPage />
      <LocationProbe />
    </MemoryRouter>,
  );
}

export function locationSearch(container: HTMLElement): string {
  return container.querySelector("[data-testid='location-search']")?.textContent ?? "";
}
