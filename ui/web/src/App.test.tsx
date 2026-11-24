import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";

// The shell polls /api/health and the pages load their lists; answer each path in its own shape so the tests
// stay offline and quiet.
const ANSWERS: Record<string, unknown> = {
  "/api/health": { status: "ok", name: "hyshys-ui" },
  "/api/events": { items: [], next_before: null },
  "/api/events/histogram": { bucket: "hour", buckets: [] },
  "/api/filters": { clients: [], models: [], upstreams: [] },
};

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const path = new URL(input, "http://local").pathname;
      return new Response(JSON.stringify(ANSWERS[path] ?? {}), { status: 200 });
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

describe("app shell", () => {
  it("renders the sidebar links with their targets", () => {
    renderAt("/");

    expect(screen.getByRole("link", { name: "Dashboard" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Tester" })).toHaveAttribute("href", "/tester");
    expect(screen.getByRole("link", { name: "Rules" })).toHaveAttribute("href", "/rules");
    expect(screen.getByRole("link", { name: "Log" })).toHaveAttribute("href", "/log");
    expect(screen.getByRole("link", { name: "Debug" })).toHaveAttribute("href", "/debug");
  });

  it("lists the sidebar entries in the order Dashboard, Log, Rule sets, Rules, Tester, Debug", () => {
    renderAt("/");

    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).getAllByRole("link").map((link) => link.getAttribute("aria-label"))).toEqual([
      "Dashboard",
      "Log",
      "Rule sets",
      "Rules",
      "Tester",
      "Debug",
    ]);
  });

  it("navigates to the Log page and shows its title", async () => {
    renderAt("/");

    fireEvent.click(screen.getByRole("link", { name: "Log" }));

    expect(await screen.findByRole("heading", { name: "Log" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Log" })).toHaveAttribute("aria-current", "page");
  });

  it("navigates to /tester and shows its placeholder title", () => {
    renderAt("/");

    fireEvent.click(screen.getByRole("link", { name: "Tester" }));

    expect(screen.getByRole("heading", { name: "Tester" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Tester" })).toHaveAttribute("aria-current", "page");
  });

  it("shows the not-found page for an unknown route", () => {
    renderAt("/no/such/page");

    expect(screen.getByRole("heading", { name: "Page not found" })).toBeInTheDocument();
  });
});
