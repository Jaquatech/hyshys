import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClientsPage } from "./ClientsPage";
import { stubApi, type Call, type Reply } from "@/components/rules/test-helpers";
import type { ClientOverview, CreatedKey } from "@/lib/api-client-keys";

const TIMEOUT = 5000;

const OVERVIEW: ClientOverview[] = [
  {
    name: "agentdesk",
    rule_set: "Ops",
    requests_24h: 12,
    hourly: [...Array<number>(22).fill(0), 5, 7],
    last_used_at: "2026-11-25 09:00:00",
    keys: [
      {
        id: 2,
        label: "laptop",
        prefix: "hh_abcde",
        created_at: "2026-11-20 10:00:00",
        last_used_at: "2026-11-25 09:00:00",
        revoked_at: null,
      },
      {
        id: 1,
        label: "old",
        prefix: "hh_zzzzz",
        created_at: "2026-11-01 10:00:00",
        last_used_at: null,
        revoked_at: "2026-11-10 10:00:00",
      },
    ],
  },
  { name: "cli", rule_set: "default", requests_24h: 0, hourly: Array<number>(24).fill(0), last_used_at: null, keys: [] },
];

const CREATED: CreatedKey = {
  id: 3,
  client: "agentdesk",
  label: "phone",
  prefix: "hh_Qx7Zr",
  created_at: "2026-11-25 10:00:00",
  key: "hh_Qx7Zr2bM9kLw4TnP8vYc1dFgHjKsUoEaIxWzNqR5tLbV",
};

type Routes = Record<string, (body: unknown) => Reply>;

function routes(extra: Routes = {}, overview: ClientOverview[] = OVERVIEW): Routes {
  return {
    "GET /api/client-keys": () => ({ status: 200, body: overview }),
    "GET /api/settings/require-key": () => ({ status: 200, body: { enabled: false } }),
    ...extra,
  };
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/clients"]}>
      <ClientsPage />
    </MemoryRouter>,
  );
}

// The card of one client.
function rowOf(name: string): HTMLElement {
  return screen.getByRole("article", { name: `Client ${name}` });
}

// Waits for the table, then opens the row of one client.
async function openClient(name: string) {
  const toggle = await screen.findByRole("button", { name }, { timeout: TIMEOUT });
  fireEvent.click(toggle);
  return screen.findByRole("button", { name: "New key" }, { timeout: TIMEOUT });
}

describe("ClientsPage", () => {
  let calls: Call[];

  beforeEach(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn(async () => undefined) },
      configurable: true,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders a card per client with identity badge, rule set, key prefix, last use, sparkline and requests", async () => {
    calls = stubApi(routes());
    renderPage();

    await screen.findByRole("list", { name: "Clients" }, { timeout: TIMEOUT });
    const agent = rowOf("agentdesk");
    expect(within(agent).getByText("Proxy key")).toBeInTheDocument();
    expect(within(agent).getByRole("link", { name: "Ops" })).toHaveAttribute("href", "/rule-sets");
    expect(within(agent).getByText("hh_abcde…")).toBeInTheDocument();
    expect(within(agent).getByText(/last used/)).toBeInTheDocument();
    expect(within(agent).getByText("12")).toBeInTheDocument();
    expect(within(agent).getByTestId("sparkline")).toBeInTheDocument();
    expect(within(agent).getByRole("button", { name: "New key for agentdesk" })).toBeInTheDocument();

    const cli = rowOf("cli");
    expect(within(cli).getByText("Header only")).toBeInTheDocument();
    expect(within(cli).getByText("never used")).toBeInTheDocument();
    expect(within(cli).getByText(/No active key/)).toBeInTheDocument();
    expect(within(cli).getByRole("link", { name: "default" })).toBeInTheDocument();
    expect(within(cli).getByRole("button", { name: "Create key for cli" })).toBeInTheDocument();
    expect(within(cli).getByRole("link", { name: "Change rule set" })).toHaveAttribute("href", "/rule-sets");
    expect(calls.map((c) => `${c.method} ${c.path}`).sort()).toEqual([
      "GET /api/client-keys",
      "GET /api/settings/require-key",
    ]);
  });

  it("shows the keys of a client when its row is opened, revoked ones included, never a hash", async () => {
    calls = stubApi(routes());
    renderPage();
    await openClient("agentdesk");

    const list = screen.getByRole("list", { name: "Keys for agentdesk" });
    expect(within(list).getByText("laptop")).toBeInTheDocument();
    expect(within(list).getByText("hh_abcde…")).toBeInTheDocument();
    expect(within(list).getByText("revoked")).toBeInTheDocument();
    expect(within(list).getByText("active")).toBeInTheDocument();
    expect(within(list).getAllByRole("button", { name: /^Revoke key/ })).toHaveLength(1);
    expect(document.body.textContent).not.toContain("key_hash");
  });

  it("a click anywhere on the client row opens the keys, and a second click closes them", async () => {
    calls = stubApi(routes());
    renderPage();
    await screen.findByRole("list", { name: "Clients" }, { timeout: TIMEOUT });

    fireEvent.click(within(rowOf("agentdesk")).getByText("12"));
    expect(await screen.findByRole("button", { name: "New key" }, { timeout: TIMEOUT })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "agentdesk" })).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(within(rowOf("agentdesk")).getByText("requests, 24 h"));
    await waitFor(() => expect(screen.queryByRole("button", { name: "New key" })).not.toBeInTheDocument(), {
      timeout: TIMEOUT,
    });
    expect(screen.getByRole("button", { name: "agentdesk" })).toHaveAttribute("aria-expanded", "false");
  });

  it("the arrow button toggles exactly once per click", async () => {
    calls = stubApi(routes());
    renderPage();
    const toggle = await screen.findByRole("button", { name: "agentdesk" }, { timeout: TIMEOUT });

    fireEvent.click(toggle);
    expect(await screen.findByRole("button", { name: "New key" }, { timeout: TIMEOUT })).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).toHaveAttribute("aria-expanded", "false"), { timeout: TIMEOUT });
    expect(screen.queryByRole("button", { name: "New key" })).not.toBeInTheDocument();
  });

  it("clicking the rule set link follows the link and does not toggle the row", async () => {
    calls = stubApi(routes());
    renderPage();
    await screen.findByRole("list", { name: "Clients" }, { timeout: TIMEOUT });

    fireEvent.click(within(rowOf("agentdesk")).getByRole("link", { name: "Ops" }));
    expect(screen.getByRole("button", { name: "agentdesk" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "New key" })).not.toBeInTheDocument();
  });

  it("New key in the open detail does not close it", async () => {
    calls = stubApi(routes());
    renderPage();
    const newKey = await openClient("agentdesk");
    fireEvent.click(newKey);

    expect(await screen.findByRole("heading", { name: "New key for agentdesk" }, { timeout: TIMEOUT })).toBeInTheDocument();
    expect(document.getElementById("client-keys-agentdesk")).not.toBeNull();
    // The open dialog hides the page from the accessibility tree, so include hidden elements.
    expect(screen.getByRole("button", { name: "agentdesk", hidden: true })).toHaveAttribute("aria-expanded", "true");
  });

  it("a click that ends a text selection does not toggle the row", async () => {
    calls = stubApi(routes());
    renderPage();
    await screen.findByRole("list", { name: "Clients" }, { timeout: TIMEOUT });

    const selection = vi.spyOn(window, "getSelection").mockReturnValue({ toString: () => "agentdesk" } as Selection);
    fireEvent.click(within(rowOf("agentdesk")).getByText("12"));
    selection.mockRestore();
    expect(screen.getByRole("button", { name: "agentdesk" })).toHaveAttribute("aria-expanded", "false");
  });

  it("New key shows the full key once with Copy and an example; closing the dialog removes the key", async () => {
    calls = stubApi(
      routes({
        "POST /api/clients/agentdesk/keys": () => ({ status: 201, body: CREATED }),
      }),
    );
    renderPage();
    const newKey = await openClient("agentdesk");
    fireEvent.click(newKey);

    expect(await screen.findByRole("heading", { name: "New key for agentdesk" }, { timeout: TIMEOUT })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Key label (optional)"), { target: { value: "phone" } });
    fireEvent.click(screen.getByRole("button", { name: "Create key" }));

    const shown = await screen.findByLabelText("New API key", undefined, { timeout: TIMEOUT });
    expect(shown.textContent).toBe(CREATED.key);
    expect(screen.getByText(/only time the full key is shown/)).toBeInTheDocument();
    expect(screen.getByText(`Authorization: Bearer ${CREATED.key}`)).toBeInTheDocument();

    const post = calls.find((c) => c.method === "POST");
    expect(post?.path).toBe("/api/clients/agentdesk/keys");
    expect(post?.body).toEqual({ label: "phone" });

    fireEvent.click(screen.getByRole("button", { name: "Copy key" }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(CREATED.key), { timeout: TIMEOUT });

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByLabelText("New API key")).not.toBeInTheDocument(), { timeout: TIMEOUT });
    expect(document.body.textContent).not.toContain(CREATED.key);
    expect(screen.queryByText(/hh_Qx7Zr/)).not.toBeInTheDocument();
  });

  it("New client asks for a name and rejects an invalid one before calling the API", async () => {
    calls = stubApi(routes());
    renderPage();
    await screen.findByRole("list", { name: "Clients" }, { timeout: TIMEOUT });

    fireEvent.click(screen.getByRole("button", { name: "New client" }));
    fireEvent.change(await screen.findByLabelText("Client name", undefined, { timeout: TIMEOUT }), {
      target: { value: "bad name" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create client" }));

    expect(await screen.findByRole("alert", undefined, { timeout: TIMEOUT })).toHaveTextContent(
      "Use 1 to 64 letters, digits, . _ or -.",
    );
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("Revoke asks for confirmation before calling the API, then reloads the list", async () => {
    calls = stubApi(
      routes({
        "DELETE /api/client-keys/2": () => ({
          status: 200,
          body: { ...OVERVIEW[0].keys[0], revoked_at: "2026-11-25 11:00:00", client: "agentdesk" },
        }),
      }),
    );
    renderPage();
    await openClient("agentdesk");

    fireEvent.click(screen.getByRole("button", { name: "Revoke key hh_abcde…" }));
    expect(await screen.findByRole("heading", { name: "Revoke this key?" }, { timeout: TIMEOUT })).toBeInTheDocument();
    expect(screen.getByText(/cannot be restored/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Revoke key" }));
    await waitFor(
      () => expect(calls.some((c) => c.method === "DELETE" && c.path === "/api/client-keys/2")).toBe(true),
      { timeout: TIMEOUT },
    );
  });

  it("Revoke can be cancelled, and no call is made", async () => {
    calls = stubApi(routes());
    renderPage();
    await openClient("agentdesk");

    fireEvent.click(screen.getByRole("button", { name: "Revoke key hh_abcde…" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }, { timeout: TIMEOUT }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Revoke this key?" })).not.toBeInTheDocument(), {
      timeout: TIMEOUT,
    });
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("explains the empty state and mentions HYSHYS_CLIENT_KEYS", async () => {
    calls = stubApi(routes({}, []));
    renderPage();
    expect(await screen.findByText("No clients yet.", undefined, { timeout: TIMEOUT })).toBeInTheDocument();
    expect(screen.getByText(/HYSHYS_CLIENT_KEYS/)).toBeInTheDocument();
    expect(calls.filter((c) => c.path === "/api/client-keys")).toHaveLength(1);
  });

  it("shows the server's message when the list cannot be loaded", async () => {
    calls = stubApi({
      "GET /api/client-keys": () => ({ status: 500, body: { error: "database is locked" } }),
      "GET /api/settings/require-key": () => ({ status: 200, body: { enabled: false } }),
    });
    renderPage();
    expect(await screen.findByRole("alert", undefined, { timeout: TIMEOUT })).toHaveTextContent(
      "Could not load clients: database is locked",
    );
  });
});
