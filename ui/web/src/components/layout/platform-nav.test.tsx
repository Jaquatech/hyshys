import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "@/App";

// The shell polls /api/health and the Documentation and Version pages load their data; answer each path so the
// tests stay offline.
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

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

describe("platform settings menu", () => {
  it("lists the platform entries in a separate nav, in the given order", () => {
    renderAt("/");

    const platform = screen.getByRole("navigation", { name: "Platform settings" });
    expect(within(platform).getAllByRole("link").map((link) => link.getAttribute("aria-label"))).toEqual([
      "Clients",
      "Users",
      "Documentation",
      "Version",
    ]);
    expect(within(platform).getByText("Platform settings")).toBeInTheDocument();
  });

  it("keeps the main group before the platform group", () => {
    renderAt("/");

    const main = screen.getByRole("navigation", { name: "Main" });
    expect(within(main).getAllByRole("link").map((link) => link.getAttribute("aria-label"))).toEqual([
      "Dashboard",
      "Log",
      "Rule sets",
      "Rules",
      "Tester",
      "Debug",
    ]);
    const platform = screen.getByRole("navigation", { name: "Platform settings" });
    expect(main.compareDocumentPosition(platform) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("marks the current platform entry and shows its name in the header", () => {
    renderAt("/clients");

    expect(screen.getByRole("link", { name: "Clients" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByTestId("page-section")).toHaveTextContent("Clients");
  });

  it("finds the header label for /version in the platform list", () => {
    renderAt("/version");

    expect(screen.getByTestId("page-section")).toHaveTextContent("Version");
    expect(screen.getByRole("link", { name: "Version" })).toHaveAttribute("href", "/version");
  });

  it("shows Documentation in the header for a document page", async () => {
    renderAt("/docs/performance");

    expect(screen.getByTestId("page-section")).toHaveTextContent("Documentation");
    expect(screen.getByRole("link", { name: "Documentation" })).toHaveAttribute("aria-current", "page");
    expect(await screen.findByRole("link", { name: "HysHys" })).toHaveAttribute("href", "/docs/readme");
  });
});

describe("placeholder pages", () => {
  it("renders the Clients page with its description and a Coming soon badge", () => {
    renderAt("/clients");

    expect(screen.getByRole("heading", { name: "Clients" })).toBeInTheDocument();
    expect(screen.getByText("Coming soon")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Create clients and API keys, assign rule sets, see usage. Today clients come from HYSHYS_CLIENT_KEYS and are listed under Rule sets.",
      ),
    ).toBeInTheDocument();
  });

  it("renders the Users page with its description and a Coming soon badge", () => {
    renderAt("/users");

    expect(screen.getByRole("heading", { name: "Users" })).toBeInTheDocument();
    expect(screen.getByText("Coming soon")).toBeInTheDocument();
    expect(screen.getByText("Admin sign-in and roles. The admin UI has no login yet.")).toBeInTheDocument();
  });
});
