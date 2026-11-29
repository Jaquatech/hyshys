import { render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "./auth-context";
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

const ADMIN = { id: 1, username: "ann", role: "admin" as const };

function renderPage(path: string, page: React.ReactElement) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>{page}</AuthProvider>
    </MemoryRouter>,
  );
}

describe("viewer role", () => {
  it("does not render New client on the Clients page", async () => {
    stubApi(viewerRoutes());
    renderPage("/clients", <ClientsPage />);

    // The role arrives with the status call: the button shows first, then goes away.
    await screen.findByRole("heading", { name: "Clients" }, { timeout: TIMEOUT });
    await waitFor(() => expect(screen.queryByRole("button", { name: "New client" })).toBeNull(), { timeout: TIMEOUT });
  });

  it("does not render New rule, the bulk bar, row switches or the editor's Save", async () => {
    stubApi(viewerRoutes());
    renderPage("/rules?rule=8", <RulesInbox />);

    await screen.findByRole("heading", { name: "Acme" }, { timeout: TIMEOUT });
    await waitFor(() => expect(screen.queryByRole("button", { name: "New rule" })).toBeNull(), { timeout: TIMEOUT });
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    expect(screen.queryByRole("toolbar", { name: "Bulk actions" })).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getAllByText("On").length).toBeGreaterThan(0);
  });

  it("still shows the write controls to an admin", async () => {
    stubApi(
      viewerRoutes({ "GET /api/auth/status": () => ({ status: 200, body: { setup_required: false, user: ADMIN } }) }),
    );
    renderPage("/rules?rule=8", <RulesInbox />);

    expect(await screen.findByRole("button", { name: "New rule" }, { timeout: TIMEOUT })).toBeEnabled();
    const editor = await screen.findByRole("region", { name: "Rule editor" }, { timeout: TIMEOUT });
    expect(await within(editor).findByRole("button", { name: "Save" }, { timeout: TIMEOUT })).toBeInTheDocument();
    expect(screen.getByRole("toolbar", { name: "Bulk actions" })).toBeInTheDocument();
  });
});
