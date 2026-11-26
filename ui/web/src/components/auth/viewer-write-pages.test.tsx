import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider, READ_ONLY_TIP } from "./auth-context";
import { DebugPage } from "@/pages/DebugPage";
import { ClientsPage } from "@/pages/ClientsPage";
import { RuleSetsInbox } from "@/components/rule-sets/RuleSetsInbox";
import { stubApi, stubResizeObserver, type Call, type Reply } from "@/components/rules/test-helpers";
import { emailRun } from "@/components/debug/debug-test-helpers";

// A viewer may read every page but change nothing: each write control on each page is disabled with the read-only
// tip, and trying them sends no write request. (The Rules page and "New client" are covered in read-only.test.tsx.)

const VIEWER = { id: 2, username: "bob", role: "viewer" as const };

type Routes = Record<string, (body: unknown) => Reply>;

const asViewer: Routes = {
  "GET /api/auth/status": () => ({ status: 200, body: { setup_required: false, user: VIEWER } }),
};

const isWrite = (c: Call) => c.method !== "GET" && c.method !== "HEAD";

function renderAs(path: string, page: React.ReactElement) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>{page}</AuthProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  stubResizeObserver();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("viewer on the Rule sets page", () => {
  it("cannot tick a cell or add a set, and no write call is made", async () => {
    const calls = stubApi({
      ...asViewer,
      "GET /api/rule-sets": () => ({
        status: 200,
        body: [
          { id: 1, name: "default", all_rules: true, rule_ids: [], clients: [], created_at: "2026-11-01 10:00:00" },
          { id: 2, name: "Ops", all_rules: false, rule_ids: [1], clients: [], created_at: "2026-11-02 10:00:00" },
        ],
      }),
      "GET /api/rules": () => ({
        status: 200,
        body: [{ id: 1, name: "Email", kind: "builtin", pattern: "email", label: "EMAIL", enabled: true }],
      }),
      "GET /api/clients": () => ({ status: 200, body: [] }),
    });
    renderAs("/rule-sets", <RuleSetsInbox />);

    const cell = await screen.findByRole("checkbox", { name: "Email in Ops" });
    await waitFor(() => expect(cell).toBeDisabled());
    expect(screen.getByRole("button", { name: "New rule set" })).toBeDisabled();

    // A disabled box takes no real click, so the page has no unsaved changes and sent no write.
    expect(screen.queryByRole("region", { name: "Unsaved changes" })).toBeNull();
    expect(calls.filter(isWrite)).toEqual([]);
  });
});

describe("viewer on the Clients page", () => {
  it("cannot create or revoke a key or turn on Require API key", async () => {
    const calls = stubApi({
      ...asViewer,
      "GET /api/settings/require-key": () => ({ status: 200, body: { enabled: false } }),
      "GET /api/client-keys": () => ({
        status: 200,
        body: [
          {
            name: "agentdesk",
            rule_set: "default",
            requests_24h: 1,
            hourly: Array<number>(24).fill(0),
            last_used_at: null,
            keys: [
              { id: 2, label: "laptop", prefix: "hh_abcde", created_at: "2026-11-20 10:00:00", last_used_at: null, revoked_at: null },
            ],
          },
        ],
      }),
    });
    renderAs("/clients", <ClientsPage />);

    const requireKey = await screen.findByRole("switch", { name: "Require API key" });
    await waitFor(() => expect(requireKey).toBeDisabled());
    expect(requireKey).toHaveAttribute("title", READ_ONLY_TIP);

    fireEvent.click(await screen.findByRole("button", { name: "agentdesk" }));
    const revoke = await screen.findByRole("button", { name: /^Revoke key/ });
    expect(revoke).toBeDisabled();
    expect(revoke).toHaveAttribute("title", READ_ONLY_TIP);
    expect(screen.getByRole("button", { name: "New key for agentdesk" })).toBeDisabled();
    expect(calls.filter(isWrite)).toEqual([]);
  });
});

describe("viewer on the Inspector", () => {
  it("cannot clear the debug data, though the runs are listed", async () => {
    const calls: Call[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = new URL(input, "http://local");
        const method = init?.method ?? "GET";
        calls.push({ method, path: url.pathname, body: undefined });
        const json = (body: unknown, status = 200) => Response.json(body, { status });
        if (url.pathname === "/api/auth/status") return json({ setup_required: false, user: VIEWER });
        if (url.pathname === "/api/debug") return json({ items: [emailRun], next_before: null });
        if (url.pathname === "/api/filters") return json({ clients: [], models: [], upstreams: [] });
        return json({ error: "not found" }, 404);
      }),
    );
    renderAs("/inspector", <DebugPage />);

    await screen.findByRole("listbox", { name: "Debug runs" });
    const clear = screen.getByRole("button", { name: "Clear all debug data" });
    await waitFor(() => expect(clear).toBeDisabled());
    expect(clear).toHaveAttribute("title", READ_ONLY_TIP);
    expect(calls.filter(isWrite)).toEqual([]);
  });
});
