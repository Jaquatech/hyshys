import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";

// The shell polls /api/health; answer it so the tests stay offline and quiet.
beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response('{"status":"ok","name":"hyshys-ui"}', { status: 200 })),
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
    expect(screen.getByRole("link", { name: "Debug" })).toHaveAttribute("href", "/debug");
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
