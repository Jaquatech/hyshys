import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RulesList } from "./RulesList";
import { stubApi, stubResizeObserver } from "./test-helpers";
import type { Rule } from "@/lib/types";

const rules: Rule[] = [
  { id: 1, name: "Email", kind: "builtin", pattern: "email", label: "EMAIL", enabled: true },
  { id: 9, name: "Project codes", kind: "regex", pattern: "PROJ-\\d{4}", label: "PROJECT", enabled: true },
  { id: 8, name: "Acme", kind: "keyword", pattern: "Acme", label: "CODENAME", enabled: true },
];

beforeEach(() => {
  stubResizeObserver();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("RulesList", () => {
  it("renders custom rules first, then built-ins", async () => {
    stubApi({ "GET /api/rules": () => ({ status: 200, body: rules }) });

    render(<RulesList />);

    // "Acme" is both a name and a pattern, so wait on the row's Edit button rather than the text.
    await screen.findByRole("button", { name: "Edit Acme" });
    const names = screen
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell")[1].textContent);
    expect(names).toEqual(["Acme", "Project codes", "Email"]);
    expect(screen.getByText("Earlier rules win when matches overlap.", { exact: false })).toBeInTheDocument();
  });

  it("gives built-ins no edit or delete actions", async () => {
    stubApi({ "GET /api/rules": () => ({ status: 200, body: rules }) });

    render(<RulesList />);

    const emailRow = (await screen.findByText("Email")).closest("tr");
    expect(emailRow).not.toBeNull();
    expect(within(emailRow as HTMLElement).queryByRole("button")).toBeNull();
    expect(within(emailRow as HTMLElement).getByText("built-in detector")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit Acme" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete Acme" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit Email" })).toBeNull();
  });

  it("saves a toggle with updateRule", async () => {
    const calls = stubApi({
      "GET /api/rules": () => ({ status: 200, body: rules }),
      "PUT /api/rules/8": () => ({ status: 200, body: { ...rules[2], enabled: false } }),
    });

    render(<RulesList />);
    const toggle = await screen.findByRole("switch", { name: "Enabled: Acme" });
    fireEvent.click(toggle);

    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "false"));
    expect(calls).toContainEqual(expect.objectContaining({ method: "PUT", path: "/api/rules/8", body: { enabled: false } }));
  });

  it("reverts a toggle and shows the error when the server refuses", async () => {
    stubApi({
      "GET /api/rules": () => ({ status: 200, body: rules }),
      "PUT /api/rules/8": () => ({ status: 500, body: { error: "database is locked" } }),
    });

    render(<RulesList />);
    const toggle = await screen.findByRole("switch", { name: "Enabled: Acme" });
    fireEvent.click(toggle);

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not disable Acme: database is locked");
    expect(toggle).toHaveAttribute("aria-checked", "true");
  });

  it("asks for confirmation before deleting", async () => {
    const calls = stubApi({
      "GET /api/rules": () => ({ status: 200, body: rules }),
      "DELETE /api/rules/8": () => ({ status: 204 }),
    });

    render(<RulesList />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete Acme" }));

    expect(await screen.findByRole("dialog")).toHaveTextContent("Delete rule?");
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(screen.queryByText("Acme")).toBeNull());
    expect(calls).toContainEqual(expect.objectContaining({ method: "DELETE", path: "/api/rules/8" }));
  });

  it("shows an empty state with a call to action, which opens the builder", async () => {
    stubApi({ "GET /api/rules": () => ({ status: 200, body: [rules[0]] }) });

    render(<RulesList />);
    fireEvent.click(await screen.findByRole("button", { name: "Create your first rule" }));

    expect(await screen.findByRole("dialog")).toHaveTextContent("What do you want to hide?");
  });

  it("offers a retry when the list cannot be loaded", async () => {
    stubApi({ "GET /api/rules": () => ({ status: 502, body: { error: "proxy not reachable" } }) });

    render(<RulesList />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load rules: proxy not reachable");
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});
