import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "@/App";

const UI = { name: "hyshys-ui", version: "0.4.0", commit: "abc1234", built: "2026-11-24T10:00:00Z", builtSource: "env" };
const CHANGELOG = "# Changelog\n\n## [Unreleased]\n\n### Added\n\n- The version page.\n";
const RELEASES =
  "# Changelog\n\n## [Unreleased]\n\n### Added\n\n- Next.\n\n## [0.4.0] - 2026-11-25\n\n- Running.\n\n## [0.3.0] - 2026-11-20\n\n- Older.\n";

const LICENSES = {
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

// Stubs the version, changelog and licences answers; the proxy part is passed in per test.
function stubApi(version: unknown, status = 200, changelog = CHANGELOG, licenses: unknown = LICENSES) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const path = new URL(input, "http://local").pathname;
      if (path === "/api/health") return Response.json({ status: "ok", name: "hyshys-ui" });
      if (path === "/api/version") return Response.json(version, { status });
      if (path === "/api/changelog") return Response.json({ markdown: changelog });
      if (path === "/api/licenses") {
        return licenses === null ? Response.json({ error: "boom" }, { status: 500 }) : Response.json(licenses);
      }
      return Response.json({ error: "not found" }, { status: 404 });
    }),
  );
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Version page", () => {
  it("shows the admin UI and proxy cards with version, commit and built", async () => {
    stubApi({
      ui: UI,
      proxy: { name: "hyshys", version: "0.4.0", commit: "def5678", built: "2026-11-23T09:00:00Z" },
    });
    renderAt("/version");

    const ui = await screen.findByRole("heading", { name: "Admin UI" });
    const uiCard = ui.closest("div.rounded-lg") as HTMLElement;
    expect(within(uiCard).getByText("0.4.0")).toBeInTheDocument();
    expect(within(uiCard).getByText("abc1234")).toBeInTheDocument();
    expect(within(uiCard).getByText("2026-11-24T10:00:00Z")).toBeInTheDocument();

    const proxy = screen.getByRole("heading", { name: "Proxy" });
    const proxyCard = proxy.closest("div.rounded-lg") as HTMLElement;
    expect(within(proxyCard).getByText("def5678")).toBeInTheDocument();
    expect(within(proxyCard).getByText("2026-11-23T09:00:00Z")).toBeInTheDocument();
    expect(screen.queryByRole("note")).toBeNull();
    expect(screen.queryByTestId("proxy-status")).toBeNull();
  });

  it("shows unknown values as a muted dash", async () => {
    stubApi({
      ui: { ...UI, commit: "unknown", built: "unknown", builtSource: "unknown" },
      proxy: { name: "hyshys", version: "0.4.0", commit: "unknown", built: "unknown" },
    });
    renderAt("/version");

    await screen.findByRole("heading", { name: "Admin UI" });
    expect(screen.queryByText("unknown")).toBeNull();
    expect(screen.getAllByText("—").length).toBe(4);
  });

  it("labels the build date Built for HYSHYS_BUILT and Commit date when it comes from git", async () => {
    stubApi({
      ui: { ...UI, builtSource: "commit", built: "2026-11-20T10:00:00Z" },
      proxy: { name: "hyshys", version: "0.4.0", commit: "def5678", built: "2026-11-23T09:00:00Z" },
    });
    renderAt("/version");

    const ui = await screen.findByRole("heading", { name: "Admin UI" });
    const uiCard = ui.closest("div.rounded-lg") as HTMLElement;
    expect(within(uiCard).getByText("Commit date")).toBeInTheDocument();
    expect(within(uiCard).queryByText("Built")).toBeNull();
    expect(within(uiCard).getByText("2026-11-20T10:00:00Z")).toBeInTheDocument();

    const proxy = screen.getByRole("heading", { name: "Proxy" });
    expect(within(proxy.closest("div.rounded-lg") as HTMLElement).getByText("Built")).toBeInTheDocument();
  });

  it("shows the proxy-down state when the proxy does not answer", async () => {
    stubApi({ ui: UI, proxy: null, proxyError: "proxy not reachable" });
    renderAt("/version");

    expect(await screen.findByText("Not reachable.")).toBeInTheDocument();
    expect(screen.getByTestId("proxy-status")).toHaveTextContent("The proxy did not answer (proxy not reachable)");
  });

  it("notes when the admin UI and the proxy versions differ", async () => {
    stubApi({
      ui: UI,
      proxy: { name: "hyshys", version: "0.3.0", commit: "def5678", built: "2026-11-23T09:00:00Z" },
    });
    renderAt("/version");

    expect(await screen.findByRole("note")).toHaveTextContent("report different versions");
  });

  it("gives the update steps under the cards", async () => {
    stubApi({ ui: UI, proxy: null, proxyError: "proxy not reachable" });
    renderAt("/version");

    const hint = await screen.findByTestId("update-hint");
    expect(hint).toHaveTextContent(
      "To update: run git pull, npm --prefix ui/web ci, npm --prefix ui/web run build, then restart the proxy and the admin UI.",
    );
    expect(within(hint).getByText("git pull").tagName).toBe("CODE");
  });

  it("shows the go run hint under the proxy card when the proxy has no commit", async () => {
    stubApi({
      ui: UI,
      proxy: { name: "hyshys", version: "0.4.0", commit: "unknown", built: "unknown" },
    });
    renderAt("/version");

    const proxy = await screen.findByRole("heading", { name: "Proxy" });
    expect(within(proxy.closest("div.rounded-lg") as HTMLElement).getByText(/Started with go run\?/)).toHaveTextContent(
      "Started with go run? Use go run -buildvcs=true ./cmd/hyshys (or build a binary) to show the commit and build time.",
    );
  });

  it("does not show the go run hint when the proxy reports its commit", async () => {
    stubApi({
      ui: UI,
      proxy: { name: "hyshys", version: "0.4.0", commit: "def5678", built: "2026-11-23T09:00:00Z" },
    });
    renderAt("/version");

    await screen.findByRole("heading", { name: "Proxy" });
    expect(screen.queryByText(/Started with go run\?/)).toBeNull();
  });

  it("renders the changelog under Version history", async () => {
    stubApi({ ui: UI, proxy: null, proxyError: "proxy not reachable" });
    renderAt("/version");

    const history = await screen.findByRole("heading", { name: "Version history" });
    const section = history.closest("section") as HTMLElement;
    expect(await within(section).findByRole("heading", { name: "[Unreleased]", level: 2 })).toBeInTheDocument();
    expect(within(section).getByText("The version page.")).toBeInTheDocument();
  });

  it("puts a running badge only on the heading of the admin UI's own version", async () => {
    stubApi({ ui: UI, proxy: null, proxyError: "proxy not reachable" }, 200, RELEASES);
    renderAt("/version");

    const history = await screen.findByRole("heading", { name: "Version history" });
    const section = history.closest("section") as HTMLElement;
    const running = await within(section).findByRole("heading", { name: /\[0\.4\.0\]/, level: 2 });
    expect(within(running).getByText("running")).toBeInTheDocument();

    const older = within(section).getByRole("heading", { name: /\[0\.3\.0\]/, level: 2 });
    expect(within(older).queryByText("running")).toBeNull();
    const unreleased = within(section).getByRole("heading", { name: "[Unreleased]", level: 2 });
    expect(within(unreleased).queryByText("running")).toBeNull();
    expect(within(section).getAllByText("running")).toHaveLength(1);
  });

  it("lists the third-party packages with the licence summary and filters them by search", async () => {
    stubApi({ ui: UI, proxy: null, proxyError: "proxy not reachable" });
    renderAt("/version");

    const heading = await screen.findByRole("heading", { name: "Third-party packages" });
    const section = heading.closest("section") as HTMLElement;

    const summary = within(section).getByRole("list", { name: "Licence summary" });
    expect(within(summary).getByText("MIT").closest("li")).toHaveTextContent("MIT 310");
    expect(within(summary).getByText("ISC").closest("li")).toHaveTextContent("ISC 1");

    expect(within(section).getByText("fastify")).toBeInTheDocument();
    expect(within(section).getByText("react")).toBeInTheDocument();

    fireEvent.change(within(section).getByRole("searchbox", { name: "Search packages" }), { target: { value: "REACT" } });
    expect(within(section).getByText("react")).toBeInTheDocument();
    expect(within(section).queryByText("fastify")).toBeNull();

    fireEvent.change(within(section).getByRole("searchbox", { name: "Search packages" }), { target: { value: "nothing-like-this" } });
    expect(within(section).getByText("No packages match the search.")).toBeInTheDocument();

    expect(within(section).getByRole("heading", { name: "Go modules" })).toBeInTheDocument();
    expect(within(section).getByText("modernc.org/sqlite")).toBeInTheDocument();
    expect(within(section).getByText("indirect")).toBeInTheDocument();
  });

  it("shows an error for the packages when they cannot be loaded", async () => {
    stubApi({ ui: UI, proxy: null, proxyError: "proxy not reachable" }, 200, CHANGELOG, null);
    renderAt("/version");

    expect(await screen.findByText(/Could not load the packages/)).toBeInTheDocument();
  });

  it("shows an error when the version cannot be loaded", async () => {
    stubApi({ error: "boom" }, 500);
    renderAt("/version");

    expect(await screen.findByText("Could not load the versions: boom")).toHaveAttribute("role", "alert");
  });
});
