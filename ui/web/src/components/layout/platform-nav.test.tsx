import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "@/App";

// The shell polls /api/health; answer it so the tests stay offline.
beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ status: "ok", name: "hyshys-ui" }), { status: 200 })),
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
