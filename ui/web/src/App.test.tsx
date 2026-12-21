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

    expect(screen.getByRole("link", { name: "Overview" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Playground" })).toHaveAttribute("href", "/playground");
    expect(screen.getByRole("link", { name: "Rules" })).toHaveAttribute("href", "/rules");
    expect(screen.getByRole("link", { name: "Traffic" })).toHaveAttribute("href", "/traffic");
    expect(screen.getByRole("link", { name: "Inspector" })).toHaveAttribute("href", "/inspector");
  });

  it("lists the Monitor and Protect entries in order", () => {
    renderAt("/");

    const order = (name: string) =>
      within(screen.getByRole("navigation", { name }))
        .getAllByRole("link")
        .map((link) => link.getAttribute("aria-label"));
    expect(order("Monitor")).toEqual(["Overview", "Traffic"]);
    expect(order("Protect")).toEqual([
      "Rules",
      "Rule sets",
      "Playground",
      "Inspector",
      "Model routing",
      "Relay routes",
      "Test lab",
    ]);
  });

  it("navigates to the Traffic page and shows its title", async () => {
    renderAt("/");

    fireEvent.click(screen.getByRole("link", { name: "Traffic" }));

    expect(await screen.findByRole("heading", { level: 1, name: "Traffic" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Traffic" })).toHaveAttribute("aria-current", "page");
  });

  it("navigates to /playground and shows its title", async () => {
    renderAt("/");

    fireEvent.click(screen.getByRole("link", { name: "Playground" }));

    expect(await screen.findByRole("heading", { level: 1, name: "Playground" }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Playground" })).toHaveAttribute("aria-current", "page");
  });

  it("shows the not-found page for an unknown route", async () => {
    renderAt("/no/such/page");

    expect(await screen.findByRole("heading", { name: "Page not found" }, { timeout: 5000 })).toBeInTheDocument();
  });
});
