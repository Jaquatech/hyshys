import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { WindowSwitch } from "./window-switch";

function Where() {
  const { search } = useLocation();
  return <output aria-label="query">{search}</output>;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <WindowSwitch />
      <Where />
    </MemoryRouter>,
  );
}

const group = () => screen.getByRole("group", { name: "Time window" });

describe("time window switch", () => {
  it("offers 1 h, 24 h, 7 d and 30 d and presses 24 h by default", () => {
    renderAt("/traffic");

    expect(within(group()).getAllByRole("button")).toHaveLength(4);
    const pressed = within(group())
      .getAllByRole("button")
      .filter((b) => b.getAttribute("aria-pressed") === "true");
    expect(pressed).toHaveLength(1);
    expect(pressed[0]).toHaveTextContent(/24/);
  });

  it("presses the window named in the URL", () => {
    renderAt("/traffic?w=30d");

    const pressed = within(group())
      .getAllByRole("button")
      .filter((b) => b.getAttribute("aria-pressed") === "true");
    expect(pressed).toHaveLength(1);
    expect(pressed[0]).toHaveTextContent(/30/);
  });

  it("writes the chosen window to ?w= and keeps the other parameters", () => {
    renderAt("/traffic?client=cli");

    fireEvent.click(within(group()).getAllByRole("button")[2]);

    const query = new URLSearchParams(screen.getByLabelText("query").textContent ?? "");
    expect(query.get("w")).toBe("7d");
    expect(query.get("client")).toBe("cli");
  });
});
