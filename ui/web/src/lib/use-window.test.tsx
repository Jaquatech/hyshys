import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { parseWindow, useWindow, windowHours } from "./use-window";

function Probe() {
  const [w, setWindow] = useWindow();
  const { search } = useLocation();
  return (
    <div>
      <span data-testid="w">{w}</span>
      <span data-testid="search">{search}</span>
      <button onClick={() => setWindow("7d")}>week</button>
    </div>
  );
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Probe />
    </MemoryRouter>,
  );
}

describe("useWindow", () => {
  it("defaults to 24h", () => {
    renderAt("/traffic");
    expect(screen.getByTestId("w")).toHaveTextContent("24h");
  });

  it("reads ?w=", () => {
    renderAt("/traffic?w=30d");
    expect(screen.getByTestId("w")).toHaveTextContent("30d");
  });

  it("falls back to 24h for an unknown value", () => {
    renderAt("/traffic?w=3y");
    expect(screen.getByTestId("w")).toHaveTextContent("24h");
  });

  it("writes ?w= and keeps other parameters", () => {
    renderAt("/traffic?client=cli");
    fireEvent.click(screen.getByText("week"));
    expect(screen.getByTestId("w")).toHaveTextContent("7d");
    expect(screen.getByTestId("search")).toHaveTextContent("client=cli");
    expect(screen.getByTestId("search")).toHaveTextContent("w=7d");
  });
});

describe("window helpers", () => {
  it("maps windows to hours", () => {
    expect(["1h", "24h", "7d", "30d"].map((w) => windowHours(parseWindow(w)))).toEqual([1, 24, 168, 720]);
  });
});
