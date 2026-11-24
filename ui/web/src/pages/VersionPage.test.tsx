import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "@/App";

const UI = { name: "hyshys-ui", version: "0.4.0", commit: "abc1234", built: "2026-11-24T10:00:00Z" };
const CHANGELOG = "# Changelog\n\n## [Unreleased]\n\n### Added\n\n- The version page.\n";

// Stubs the version and changelog answers; the proxy part is passed in per test.
function stubApi(version: unknown, status = 200) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const path = new URL(input, "http://local").pathname;
      if (path === "/api/health") return Response.json({ status: "ok", name: "hyshys-ui" });
      if (path === "/api/version") return Response.json(version, { status });
      if (path === "/api/changelog") return Response.json({ markdown: CHANGELOG });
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
      ui: { ...UI, commit: "unknown", built: "unknown" },
      proxy: { name: "hyshys", version: "0.4.0", commit: "unknown", built: "unknown" },
    });
    renderAt("/version");

    await screen.findByRole("heading", { name: "Admin UI" });
    expect(screen.queryByText("unknown")).toBeNull();
    expect(screen.getAllByText("—").length).toBe(4);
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

  it("renders the changelog under Version history", async () => {
    stubApi({ ui: UI, proxy: null, proxyError: "proxy not reachable" });
    renderAt("/version");

    const history = await screen.findByRole("heading", { name: "Version history" });
    const section = history.closest("section") as HTMLElement;
    expect(await within(section).findByRole("heading", { name: "[Unreleased]", level: 2 })).toBeInTheDocument();
    expect(within(section).getByText("The version page.")).toBeInTheDocument();
  });

  it("shows an error when the version cannot be loaded", async () => {
    stubApi({ error: "boom" }, 500);
    renderAt("/version");

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the versions: boom");
  });
});
