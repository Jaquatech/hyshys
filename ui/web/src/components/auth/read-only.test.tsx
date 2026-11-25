import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { READ_ONLY_TIP, AuthProvider } from "./auth-context";
import { ClientsPage } from "@/pages/ClientsPage";
import { RulesInbox } from "@/components/rules/RulesInbox";
import { stubApi, stubResizeObserver, type Reply } from "@/components/rules/test-helpers";
import type { Rule } from "@/lib/types";

const TIMEOUT = 5000;

const VIEWER = { id: 2, username: "bob", role: "viewer" as const };

const RULE: Rule = { id: 8, name: "Acme", kind: "keyword", pattern: "Acme", label: "CODENAME", enabled: true };

function viewerRoutes(extra: Record<string, (body: unknown) => Reply> = {}) {
  return {
    "GET /api/auth/status": () => ({ status: 200, body: { setup_required: false, user: VIEWER } }),
    "GET /api/client-keys": () => ({ status: 200, body: [] }),
    "GET /api/settings/require-key": () => ({ status: 200, body: { enabled: false } }),
    "GET /api/rules": () => ({ status: 200, body: [RULE] }),
    "GET /api/rules/builtin": () => ({ status: 200, body: [] }),
    "POST /api/test": () => ({ status: 200, body: { cleaned: "", matches: [], rules: [], errors: [], total_micros: 0 } }),
    ...extra,
  };
}

beforeEach(() => {
  stubResizeObserver();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("viewer role", () => {
  it("disables New client on the Clients page, with the read-only tooltip", async () => {
    stubApi(viewerRoutes());
    render(
      <MemoryRouter initialEntries={["/clients"]}>
        <AuthProvider>
          <ClientsPage />
        </AuthProvider>
      </MemoryRouter>,
    );

    const button = await screen.findByRole("button", { name: "New client" }, { timeout: TIMEOUT });
    // The role arrives with the status call, so wait for the button to turn read-only.
    await waitFor(() => expect(button).toBeDisabled(), { timeout: TIMEOUT });
    expect(button).toHaveAttribute("title", READ_ONLY_TIP);
  });

  it("disables New rule and the rule editor's Save", async () => {
    stubApi(viewerRoutes());
    render(
      <MemoryRouter initialEntries={["/rules?rule=8"]}>
        <AuthProvider>
          <RulesInbox />
        </AuthProvider>
      </MemoryRouter>,
    );

    const newRule = await screen.findByRole("button", { name: "New rule" }, { timeout: TIMEOUT });
    const save = await screen.findByRole("button", { name: "Save" }, { timeout: TIMEOUT });
    await waitFor(() => expect(newRule).toBeDisabled(), { timeout: TIMEOUT });
    expect(newRule).toHaveAttribute("title", READ_ONLY_TIP);
    expect(save).toBeDisabled();
    expect(save).toHaveAttribute("title", READ_ONLY_TIP);
  });
});
