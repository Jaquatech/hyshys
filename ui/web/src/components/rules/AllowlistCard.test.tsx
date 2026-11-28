import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "@/components/auth/auth-context";
import { AllowlistCard } from "./AllowlistCard";
import { RuleBuilder } from "./RuleBuilder";
import { stubApi, stubResizeObserver } from "./test-helpers";

const TIMEOUT = 5000;

const status = (role: "admin" | "viewer") => () => ({
  status: 200,
  body: { setup_required: false, user: { id: 1, username: "u", role } },
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AllowlistCard", () => {
  it("loads the entries and saves the edited list for an admin", async () => {
    const calls = stubApi({
      "GET /api/auth/status": status("admin"),
      "GET /api/settings/allowlist": () => ({ status: 200, body: { entries: ["Acme Oy"] } }),
      "PUT /api/settings/allowlist": (body) => ({ status: 200, body }),
    });
    render(
      <AuthProvider>
        <AllowlistCard />
      </AuthProvider>,
    );

    const box = await screen.findByLabelText("Allow list entries", {}, { timeout: TIMEOUT });
    await waitFor(() => expect(box).toHaveValue("Acme Oy"), { timeout: TIMEOUT });
    fireEvent.change(box, { target: { value: "Acme Oy\n\n Jane Example " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true), { timeout: TIMEOUT });
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ entries: ["Acme Oy", "Jane Example"] });
  });

  it("is absent for a viewer", async () => {
    const calls = stubApi({
      "GET /api/auth/status": status("viewer"),
      "GET /api/settings/allowlist": () => ({ status: 200, body: { entries: [] } }),
    });
    render(
      <AuthProvider>
        <AllowlistCard />
      </AuthProvider>,
    );

    await waitFor(() => expect(calls.some((c) => c.path === "/api/auth/status")).toBe(true), { timeout: TIMEOUT });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByLabelText("Allow list entries")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });
});

describe("RuleBuilder deny list", () => {
  it("keeps many phrases as one keyword rule when asked", async () => {
    stubResizeObserver();
    const calls = stubApi({
      "POST /api/test": (body) => ({
        status: 200,
        body: { cleaned: (body as { text: string }).text, matches: [], rules: [], errors: [], total_micros: 0 },
      }),
      "POST /api/rules": (body) => ({ status: 201, body: { id: 1, ...(body as object) } }),
    });
    render(<RuleBuilder open editing={null} onSaved={vi.fn()} onOpenChange={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /Specific words or names/ }));
    fireEvent.change(screen.getByLabelText(/Words or names, one per line/), {
      target: { value: "Acme Oy\nFalcon Ltd\nNova" },
    });
    fireEvent.click(screen.getByLabelText(/Keep as one rule/));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    const save = await screen.findByRole("button", { name: /Save rule/ });
    await waitFor(() => expect(save).toBeEnabled(), { timeout: TIMEOUT });
    fireEvent.click(save);

    await waitFor(() => expect(calls.filter((c) => c.method === "POST" && c.path === "/api/rules")).toHaveLength(1), {
      timeout: TIMEOUT,
    });
    const created = calls.find((c) => c.method === "POST" && c.path === "/api/rules")?.body as { kind: string; pattern: string };
    expect(created.kind).toBe("keyword");
    expect(created.pattern).toBe("Acme Oy\nFalcon Ltd\nNova");
  });
});
