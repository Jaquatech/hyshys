import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "./auth-context";
import { DebugPage } from "@/pages/DebugPage";
import { TesterPage } from "@/pages/TesterPage";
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

    // Ticks are read-only marks (no input) and the set controls are gone.
    await screen.findByRole("img", { name: "Email in Ops: included" });
    await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull());
    expect(screen.queryByRole("button", { name: "New rule set" })).toBeNull();
    expect(screen.queryByLabelText(/^Add client to/)).toBeNull();
    expect(screen.queryByRole("button", { name: /^Options for/ })).toBeNull();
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

    await screen.findByRole("button", { name: "agentdesk" });
    await waitFor(() => expect(screen.queryByRole("switch", { name: "Require API key" })).toBeNull());
    expect(await screen.findByText("Off")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "agentdesk" }));
    await screen.findByRole("list", { name: "Keys for agentdesk" });
    expect(screen.queryByRole("button", { name: /^Revoke key/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /New key/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Create key/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "New client" })).toBeNull();
    expect(screen.queryByText("Change rule set")).toBeNull();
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
    await waitFor(() => expect(screen.queryByRole("button", { name: "Clear all debug data" })).toBeNull());
    // The pause switch is a view setting and stays.
    expect(screen.getByRole("switch", { name: "Pause auto refresh" })).toBeInTheDocument();
    expect(calls.filter(isWrite)).toEqual([]);
  });

  it("still gives an admin the clear button", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = new URL(input, "http://local");
        const json = (body: unknown, status = 200) => Response.json(body, { status });
        if (url.pathname === "/api/auth/status") {
          return json({ setup_required: false, user: { id: 1, username: "ann", role: "admin" } });
        }
        if (url.pathname === "/api/debug") return json({ items: [emailRun], next_before: null });
        if (url.pathname === "/api/filters") return json({ clients: [], models: [], upstreams: [] });
        return json({ error: "not found" }, 404);
      }),
    );
    renderAs("/inspector", <DebugPage />);

    await screen.findByRole("listbox", { name: "Debug runs" });
    expect(await screen.findByRole("button", { name: "Clear all debug data" })).toBeEnabled();
  });
});

describe("viewer on the Playground", () => {
  it("sees a notice and no form, and no test call is sent", async () => {
    const calls = stubApi({ ...asViewer });
    renderAs("/playground", <TesterPage />);

    expect(await screen.findByText("The Playground is for admins.")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(calls.filter((c) => c.path === "/api/test")).toEqual([]);
  });
});
