import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "@/App";
import { AuthProvider } from "@/components/auth/auth-context";

// The shell polls /api/health and the Docs and Version pages load their data; answer each path so the tests
// stay offline.
const ANSWERS: Record<string, unknown> = {
  "/api/health": { status: "ok", name: "hyshys-ui" },
  "/api/docs": [{ name: "readme", title: "HysHys" }],
  "/api/docs/readme": { name: "readme", title: "HysHys", markdown: "# HysHys\n" },
  "/api/version": {
    ui: { name: "hyshys-ui", version: "0.4.0", commit: "abc1234", built: "unknown" },
    proxy: null,
    proxyError: "proxy not reachable",
  },
  "/api/changelog": { markdown: "# Changelog\n" },
};

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const path = new URL(input, "http://local").pathname;
      return new Response(JSON.stringify(ANSWERS[path] ?? { error: "not found" }), {
        status: path in ANSWERS ? 200 : 404,
      });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function Where() {
  const { pathname, search } = useLocation();
  return <div data-testid="where">{pathname + search}</div>;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
      <Where />
    </MemoryRouter>,
  );
}

function labels(nav: HTMLElement): (string | null)[] {
  return within(nav).getAllByRole("link").map((link) => link.getAttribute("aria-label"));
}

describe("sidebar groups", () => {
  it("has the groups Monitor, Protect and Platform in that order", () => {
    renderAt("/");

    const navs = ["Monitor", "Protect", "Platform"].map((name) => screen.getByRole("navigation", { name }));
    expect(labels(navs[0])).toEqual(["Overview", "Traffic"]);
    expect(labels(navs[1])).toEqual(["Rules", "Rule sets", "Playground", "Inspector", "Model routing", "Relay routes", "Test lab"]);
    expect(labels(navs[2])).toEqual(["Clients", "Connect a client", "Users", "Settings", "Docs"]);
    expect(navs[0].compareDocumentPosition(navs[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(navs[1].compareDocumentPosition(navs[2]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("hides the Playground from a viewer, in the sidebar and in the search palette", async () => {
    ANSWERS["/api/auth/status"] = { setup_required: false, user: { id: 2, username: "bob", role: "viewer" } };
    try {
      render(
        <MemoryRouter initialEntries={["/"]}>
          <AuthProvider>
            <App />
          </AuthProvider>
        </MemoryRouter>,
      );

      await waitFor(() => expect(screen.queryByRole("link", { name: "Playground" })).toBeNull());
      const navs = ["Monitor", "Protect", "Platform"].map((name) => screen.getByRole("navigation", { name }));
      expect(labels(navs[1])).toEqual(["Rules", "Rule sets", "Inspector", "Model routing", "Relay routes", "Test lab"]);
      expect(labels(navs[2])).not.toContain("Settings");

      fireEvent.keyDown(window, { key: "k", ctrlKey: true });
      const input = await screen.findByRole("combobox", { name: "Search pages, rules, clients" });
      fireEvent.change(input, { target: { value: "playground" } });
      expect(screen.queryByRole("option", { name: /Playground/ })).toBeNull();
    } finally {
      delete ANSWERS["/api/auth/status"];
    }
  });

  it("tags neither Relay routes nor Users as Soon", () => {
    renderAt("/");

    expect(within(screen.getByRole("link", { name: "Relay routes" })).queryByText("Soon")).not.toBeInTheDocument();
    expect(within(screen.getByRole("link", { name: "Users" })).queryByText("Soon")).not.toBeInTheDocument();
  });

  it("marks the current entry and shows its page title", async () => {
    renderAt("/clients");

    expect(screen.getByRole("link", { name: "Clients" })).toHaveAttribute("aria-current", "page");
    expect(await screen.findByRole("heading", { level: 1, name: "Clients" })).toBeInTheDocument();
  });

  it("shows Docs as current for a document page", async () => {
    renderAt("/docs/performance");

    expect(screen.getByRole("link", { name: "Docs" })).toHaveAttribute("aria-current", "page");
    expect(await screen.findByRole("link", { name: "HysHys" })).toHaveAttribute("href", "/docs/readme");
  });

  it("has no Version entry: its pages are tabs of Docs", () => {
    renderAt("/");

    expect(screen.queryByRole("link", { name: "Version" })).toBeNull();
    expect(screen.queryByRole("link", { name: "System" })).toBeNull();
  });
});

describe("old paths", () => {
  it.each([
    ["/log?status=5xx&client=cli", "/traffic?status=5xx&client=cli"],
    ["/tester", "/playground"],
    ["/debug?client=cli", "/inspector?client=cli"],
    ["/version", "/docs?tab=history"],
    ["/system", "/docs?tab=system"],
    ["/version?x=1", "/docs?x=1&tab=history"],
    ["/system?tab=history", "/docs?tab=system"],
  ])("%s redirects to %s and keeps the query", async (from, to) => {
    renderAt(from);

    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe(to));
  });

  it("opens the Connect page", async () => {
    renderAt("/connect");
    expect(await screen.findByRole("heading", { level: 1, name: "Connect a client" })).toBeInTheDocument();
  });

  it("renders the Relay routes page", async () => {
    renderAt("/routes");
    expect(await screen.findByRole("heading", { level: 1, name: "Relay routes" })).toBeInTheDocument();
  });
});

describe("command menu", () => {
  it("opens with Ctrl+K and goes to the first match on Enter", async () => {
    renderAt("/traffic");

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const input = await screen.findByRole("combobox", { name: "Search pages, rules, clients" });
    fireEvent.change(input, { target: { value: "rul" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/rules"));
    expect(screen.getByTestId("where").textContent).not.toContain("rule-sets");
  });

  it("moves with the arrow keys", async () => {
    renderAt("/traffic");

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const input = await screen.findByRole("combobox", { name: "Search pages, rules, clients" });
    fireEvent.change(input, { target: { value: "rul" } });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/rule-sets"));
  });
});

describe("Users page", () => {
  it("renders the Users page without the Coming soon badge", async () => {
    renderAt("/users");

    expect(await screen.findByRole("heading", { name: "Users" })).toBeInTheDocument();
    expect(screen.queryByText("Coming soon")).not.toBeInTheDocument();
    // The users list is not in ANSWERS, so the page reports that it could not load.
    expect(await screen.findByText(/Could not load users/, undefined, { timeout: 5000 })).toBeInTheDocument();
  });
});
