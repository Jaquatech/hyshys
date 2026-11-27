import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "@/App";

// Version history and System information are tabs of the Docs page (ui06); this file covers those two tabs.

const UI = { name: "hyshys-ui", version: "0.4.0", commit: "abc1234", built: "2026-11-24T10:00:00Z", builtSource: "env" };
const SYSTEM = {
  live_addr: "127.0.0.1:8787",
  debug_addr: "127.0.0.1:8790",
  ui_addr: "127.0.0.1:8788",
  upstream_host: "api.openai.com",
  db_bytes: 4_404_019,
  retention_hours: 48,
  retention_days: 2,
};
const CHANGELOG = "# Changelog\n\n## [Unreleased]\n\n### Added\n\n- The version page.\n";
const RELEASES =
  "# Changelog\n\nIntro text.\n\n## [Unreleased]\n\n### Added\n\n- Next.\n\n## [0.4.0] - 2026-11-25\n\n### Fixed\n\n- Running with `code`.\n\n## [0.3.0] - 2026-11-20\n\n- Older.\n";

const LICENSES = {
  copyright: "Copyright (c) 2026 HysHys contributors",
  npm: [
    { name: "fastify", version: "5.1.0", license: "MIT", scope: "ui" },
    { name: "react", version: "18.3.1", license: "MIT", scope: "web" },
    { name: "tsx", version: "4.19.0", license: "ISC", scope: "ui, web" },
  ],
  go: [
    { name: "modernc.org/sqlite", version: "v1.34.5", indirect: false },
    { name: "github.com/google/uuid", version: "v1.6.0", indirect: true },
  ],
  summary: [
    { license: "MIT", count: 310 },
    { license: "ISC", count: 1 },
  ],
};

const DOCS = [{ name: "readme", title: "HysHys" }];

// Stubs the docs, version, changelog and licences answers; the version body is passed in per test.
function stubApi(version: unknown, status = 200, changelog = CHANGELOG, licenses: unknown = LICENSES) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const path = new URL(input, "http://local").pathname;
      if (path === "/api/health") return Response.json({ status: "ok", name: "hyshys-ui" });
      if (path === "/api/docs") return Response.json(DOCS);
      if (path === "/api/docs/readme") return Response.json({ name: "readme", title: "HysHys", markdown: "# HysHys\n" });
      if (path === "/api/version") return Response.json(version, { status });
      if (path === "/api/changelog") return Response.json({ markdown: changelog });
      if (path === "/api/licenses") {
        return licenses === null ? Response.json({ error: "boom" }, { status: 500 }) : Response.json(licenses);
      }
      return Response.json({ error: "not found" }, { status: 404 });
    }),
  );
}

const DOWN = { ui: UI, proxy: null, proxyError: "proxy not reachable", system: SYSTEM };

// Shows the query string of the current location, so a test can check the tab in the URL.
function LocationProbe() {
  return <output data-testid="search">{useLocation().search}</output>;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
      <LocationProbe />
    </MemoryRouter>,
  );
}

// Radix tabs switch on mouse down, not on click.
function selectTab(name: string) {
  fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0, ctrlKey: false });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Docs page tabs", () => {
  it("has Documentation, Version history and System information, and opens Documentation by default", async () => {
    stubApi(DOWN);
    renderAt("/docs");

    expect((await screen.findAllByRole("tab")).map((t) => t.textContent)).toEqual([
      "Documentation",
      "Version history",
      "System information",
    ]);
    expect(screen.getByRole("tab", { name: "Documentation" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("heading", { name: "HysHys", level: 1 })).toBeInTheDocument();
  });

  it("opens the tab named by ?tab= and falls back to Documentation for an unknown value", async () => {
    stubApi(DOWN);
    const first = renderAt("/docs?tab=system");
    expect(await screen.findByRole("heading", { name: "Admin UI" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "System information" })).toHaveAttribute("aria-selected", "true");
    first.unmount();

    const second = renderAt("/docs?tab=history");
    expect(await screen.findByRole("heading", { name: "Unreleased", level: 2 })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Version history" })).toHaveAttribute("aria-selected", "true");
    second.unmount();

    renderAt("/docs?tab=nonsense");
    expect(await screen.findByRole("heading", { name: "HysHys", level: 1 })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Documentation" })).toHaveAttribute("aria-selected", "true");
  });

  it("keeps the tab in the URL as the tab changes, and drops it for Documentation", async () => {
    stubApi(DOWN);
    renderAt("/docs");
    await screen.findByRole("heading", { name: "HysHys", level: 1 });

    selectTab("System information");
    expect(await screen.findByRole("heading", { name: "Admin UI" })).toBeInTheDocument();
    expect(screen.getByTestId("search")).toHaveTextContent("?tab=system");

    selectTab("Version history");
    expect(await screen.findByRole("heading", { name: "Unreleased", level: 2 })).toBeInTheDocument();
    expect(screen.getByTestId("search")).toHaveTextContent("?tab=history");

    selectTab("Documentation");
    expect(await screen.findByRole("heading", { name: "HysHys", level: 1 })).toBeInTheDocument();
    expect(screen.getByTestId("search").textContent).toBe("");
  });

  it("does not ask for the changelog or the packages while Documentation is open", async () => {
    stubApi(DOWN);
    renderAt("/docs");
    await screen.findByRole("heading", { name: "HysHys", level: 1 });

    const asked = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]));
    expect(asked).not.toContain("/api/changelog");
    expect(asked).not.toContain("/api/licenses");
  });
});

describe("Version history tab", () => {
  it("shows each release with its version, date and sections, and the running badge on the matching release only", async () => {
    stubApi(DOWN, 200, RELEASES);
    renderAt("/docs?tab=history");

    const running = await screen.findByRole("heading", { name: /^0\.4\.0/, level: 2 });
    const article = running.closest("article") as HTMLElement;
    expect(within(article).getByText("running")).toBeInTheDocument();
    expect(within(article).getByText("2026-11-25")).toBeInTheDocument();
    expect(within(article).getByRole("heading", { name: "Fixed", level: 3 })).toBeInTheDocument();
    expect(within(article).getByText("code").tagName).toBe("CODE");

    const older = screen.getByRole("heading", { name: /^0\.3\.0/, level: 2 });
    expect(within(older.closest("article") as HTMLElement).queryByText("running")).toBeNull();
    expect(within(older.closest("article") as HTMLElement).getByText("2026-11-20")).toBeInTheDocument();

    const unreleased = screen.getByRole("heading", { name: "Unreleased", level: 2 });
    expect(within(unreleased.closest("article") as HTMLElement).queryByText(/\d{4}-\d{2}-\d{2}/)).toBeNull();
    expect(screen.getAllByText("running")).toHaveLength(1);
  });

  it("does not show the changelog title or its intro", async () => {
    stubApi(DOWN, 200, RELEASES);
    renderAt("/docs?tab=history");

    await screen.findByRole("heading", { name: /^0\.4\.0/, level: 2 });
    expect(screen.queryByRole("heading", { name: "Changelog" })).toBeNull();
    expect(screen.queryByText("Intro text.")).toBeNull();
  });

  it("falls back to the whole changelog when it has no release headings", async () => {
    stubApi(DOWN, 200, "Just a note about the project.\n");
    renderAt("/docs?tab=history");

    expect(await screen.findByText("Just a note about the project.")).toBeInTheDocument();
  });

  it("shows an error when the changelog cannot be loaded", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const path = new URL(input, "http://local").pathname;
        if (path === "/api/health") return Response.json({ status: "ok", name: "hyshys-ui" });
        if (path === "/api/version") return Response.json(DOWN);
        if (path === "/api/changelog") return Response.json({ error: "boom" }, { status: 500 });
        return Response.json({ error: "not found" }, { status: 404 });
      }),
    );
    renderAt("/docs?tab=history");

    expect(await screen.findByText(/Could not load the changelog/)).toHaveAttribute("role", "alert");
  });
});

describe("System information tab", () => {
  it("shows both builds, the go run hint, the copyright line and the licence chips", async () => {
    stubApi({
      ui: { ...UI, builtSource: "commit", built: "2026-11-20T10:00:00Z" },
      proxy: { name: "hyshys", version: "0.4.0", commit: "unknown", built: "unknown" },
      system: SYSTEM,
    });
    renderAt("/docs?tab=system");

    const uiCard = await screen.findByRole("group", { name: "Admin UI build" });
    expect(within(uiCard).getByText("0.4.0")).toBeInTheDocument();
    expect(within(uiCard).getByText("abc1234")).toBeInTheDocument();
    expect(within(uiCard).getByText("Commit date")).toBeInTheDocument();

    const proxyCard = screen.getByRole("group", { name: "Proxy build" });
    expect(within(proxyCard).getByText(/Started with go run\?/)).toHaveTextContent("go run -buildvcs=true ./cmd/hyshys");

    expect(screen.getByText("Copyright (c) 2026 HysHys contributors")).toBeInTheDocument();
    const summary = screen.getByRole("list", { name: "Licence summary" });
    expect(within(summary).getByText("MIT").closest("li")).toHaveTextContent("MIT · 310");
    expect(within(summary).getByText("ISC").closest("li")).toHaveTextContent("ISC · 1");
  });

  it("shows listeners, upstream, database size and retention from the system block", async () => {
    stubApi({ ui: UI, proxy: null, proxyError: "proxy not reachable", system: SYSTEM });
    renderAt("/docs?tab=system");

    await screen.findByRole("heading", { name: "Listeners and storage" });
    const values = Object.fromEntries(
      screen.getAllByRole("term").map((term) => [term.textContent, term.nextElementSibling?.textContent]),
    );
    expect(values["Live listener"]).toBe("127.0.0.1:8787");
    expect(values["Debug listener"]).toBe("127.0.0.1:8790");
    expect(values["Admin UI"]).toBe("127.0.0.1:8788");
    expect(values["Upstream"]).toBe("api.openai.com");
    expect(values["Database size"]).toBe("4.2 MB");
    expect(values["Debug payloads kept"]).toBe("48 hours (2 days)");
  });

  it("shows plain settings only: no secret fields, even when the API sends one by mistake", async () => {
    const LEAK = "not-a-real-secret-value";
    stubApi({
      ui: UI,
      proxy: null,
      proxyError: "proxy not reachable",
      system: { ...SYSTEM, upstream_key: LEAK, client_keys: [LEAK], password: LEAK },
    });
    renderAt("/docs?tab=system");

    await screen.findByRole("heading", { name: "Listeners and storage" });
    expect(screen.queryByText(LEAK)).toBeNull();
    expect(screen.queryByText(/key|password|secret|token/i, { selector: "dt" })).toBeNull();
    expect(document.querySelector('input[type="password"]')).toBeNull();
  });

  it("leaves out the listeners block when the API sends no system block", async () => {
    stubApi({ ui: UI, proxy: null, proxyError: "proxy not reachable" });
    renderAt("/docs?tab=system");

    await screen.findByRole("heading", { name: "Admin UI" });
    expect(screen.queryByRole("heading", { name: "Listeners and storage" })).toBeNull();
  });

  it("shows the proxy-down state when the proxy does not answer", async () => {
    stubApi(DOWN);
    renderAt("/docs?tab=system");

    expect(await screen.findByText("Not reachable.")).toBeInTheDocument();
    expect(screen.getByTestId("proxy-status")).toHaveTextContent("The proxy did not answer (proxy not reachable)");
  });

  it("notes when the admin UI and the proxy versions differ", async () => {
    stubApi({
      ui: UI,
      proxy: { name: "hyshys", version: "0.3.0", commit: "def5678", built: "2026-11-23T09:00:00Z" },
      system: SYSTEM,
    });
    renderAt("/docs?tab=system");

    expect(await screen.findByRole("note")).toHaveTextContent("report different versions");
  });

  it("keeps the packages collapsed until Show all is pressed", async () => {
    stubApi(DOWN);
    renderAt("/docs?tab=system");

    const heading = await screen.findByRole("heading", { name: "Third-party packages" });
    const section = heading.closest("section") as HTMLElement;
    expect(within(section).queryByText("fastify")).toBeNull();
    expect(within(section).queryByRole("searchbox", { name: "Search packages" })).toBeNull();

    const show = within(section).getByRole("button", { name: "Show all 3 packages" });
    expect(show).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(show);

    expect(within(section).getByText("fastify")).toBeInTheDocument();
    expect(within(section).getByRole("button", { name: "Hide packages" })).toHaveAttribute("aria-expanded", "true");

    fireEvent.change(within(section).getByRole("searchbox", { name: "Search packages" }), { target: { value: "REACT" } });
    expect(within(section).getByText("react")).toBeInTheDocument();
    expect(within(section).queryByText("fastify")).toBeNull();

    fireEvent.change(within(section).getByRole("searchbox", { name: "Search packages" }), { target: { value: "nothing-like-this" } });
    expect(within(section).getByText("No packages match the search.")).toBeInTheDocument();

    expect(within(section).getByRole("heading", { name: "Go modules" })).toBeInTheDocument();
    expect(within(section).getByText("modernc.org/sqlite")).toBeInTheDocument();
    expect(within(section).getByText("indirect")).toBeInTheDocument();

    fireEvent.click(within(section).getByRole("button", { name: "Hide packages" }));
    expect(within(section).queryByText("modernc.org/sqlite")).toBeNull();
  });

  it("shows an error for the packages when they cannot be loaded", async () => {
    stubApi(DOWN, 200, CHANGELOG, null);
    renderAt("/docs?tab=system");

    expect(await screen.findByText(/Could not load the packages/)).toBeInTheDocument();
  });

  it("shows an error when the version cannot be loaded", async () => {
    stubApi({ error: "boom" }, 500);
    renderAt("/docs?tab=system");

    expect(await screen.findByText("Could not load the versions: boom")).toHaveAttribute("role", "alert");
  });
});
