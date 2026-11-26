import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TopBar } from "./top-bar";

const UI = { name: "hyshys-ui", version: "0.4.0", commit: "abc1234", built: "unknown" };
const PROXY = { name: "hyshys", version: "0.4.0", commit: "abc1234", built: "unknown" };

interface Answers {
  version?: unknown;
  rules?: { status: number; body: unknown };
  stats?: unknown;
}

// Answers the three calls the bar makes: /api/version, /api/rules/status and /api/stats.
function stubApi({ version, rules, stats }: Answers) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const path = new URL(input, "http://local").pathname;
      if (path === "/api/version") return Response.json(version ?? { ui: UI, proxy: PROXY });
      if (path === "/api/rules/status") {
        const r = rules ?? { status: 200, body: { version: 1, loaded: 12, errors: [] } };
        return Response.json(r.body, { status: r.status });
      }
      if (path === "/api/stats") return Response.json(stats ?? { upstreams: [] });
      return Response.json({ error: "not found" }, { status: 404 });
    }),
  );
}

function renderBar() {
  return render(
    <MemoryRouter>
      <TopBar />
    </MemoryRouter>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("top bar", () => {
  it("shows the two listeners with their ports and the upstream host", async () => {
    stubApi({ stats: { upstreams: [{ upstream: "api.openai.com", model: "gpt", count: 3, errors: 0, avg_ms: 10 }] } });
    renderBar();

    expect(await screen.findByText("Upstream api.openai.com")).toBeInTheDocument();
    expect(screen.getByText(":8787")).toBeInTheDocument();
    expect(screen.getByText(":8790")).toBeInTheDocument();
  });

  it("says both listeners are running when the proxy answers", async () => {
    stubApi({});
    renderBar();

    expect(await screen.findByTitle(/Live listener.*\(running\)/)).toBeInTheDocument();
    expect(screen.getByTitle(/Debug listener.*\(running\)/)).toBeInTheDocument();
  });

  it("says both listeners are not reachable when the version call has no proxy", async () => {
    stubApi({ version: { ui: UI, proxy: null, proxyError: "proxy not reachable" } });
    renderBar();

    expect(await screen.findByTitle(/Live listener.*\(not reachable\)/)).toBeInTheDocument();
    expect(screen.getByTitle(/Debug listener.*\(not reachable\)/)).toBeInTheDocument();
  });

  it("says not reachable when the rule status call fails", async () => {
    stubApi({ rules: { status: 502, body: { error: "proxy not reachable" } } });
    renderBar();

    expect(await screen.findByTitle(/Live listener.*\(not reachable\)/)).toBeInTheDocument();
  });

  it("names the upstream unknown until traffic shows one", async () => {
    stubApi({ stats: { upstreams: [] } });
    renderBar();

    expect(await screen.findByText("Upstream unknown")).toBeInTheDocument();
  });

  it("offers the command menu", async () => {
    stubApi({});
    renderBar();

    expect(await screen.findByRole("button", { name: /search|jump|command/i })).toBeInTheDocument();
  });
});
