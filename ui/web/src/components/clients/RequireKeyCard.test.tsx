import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RequireKeyCard } from "./RequireKeyCard";
import { stubApi, stubResizeObserver, type Call, type Reply } from "@/components/rules/test-helpers";

const TIMEOUT = 5000;

type Routes = Record<string, (body: unknown) => Reply>;

function routes(saved: boolean, extra: Routes = {}): Routes {
  return {
    "GET /api/settings/require-key": () => ({ status: 200, body: { enabled: saved } }),
    ...extra,
  };
}

// The switch is labelled by the card's heading "Require API key".
async function switchOf() {
  return screen.findByRole("switch", { name: "Require API key" }, { timeout: TIMEOUT });
}

describe("RequireKeyCard", () => {
  let calls: Call[];

  beforeEach(() => {
    stubResizeObserver();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the saved state after loading: off by default, on when saved", async () => {
    calls = stubApi(routes(false));
    const { unmount } = render(<RequireKeyCard activeKeys={2} />);
    expect(await switchOf()).toHaveAttribute("aria-checked", "false");
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /api/settings/require-key"]);
    unmount();

    calls = stubApi(routes(true));
    render(<RequireKeyCard activeKeys={2} />);
    await waitFor(() => expect(screen.getByRole("switch", { name: "Require API key" })).toHaveAttribute("aria-checked", "true"), {
      timeout: TIMEOUT,
    });
  });

  it("turning on opens the confirmation with the active key count and no warning when there are keys", async () => {
    calls = stubApi(routes(false));
    render(<RequireKeyCard activeKeys={2} />);
    fireEvent.click(await switchOf());

    const dialog = await screen.findByRole("dialog", { name: "Require an API key?" }, { timeout: TIMEOUT });
    expect(dialog).toHaveTextContent("Active database keys: 2");
    expect(dialog).toHaveTextContent("X-HysHys-Client header");
    expect(dialog).not.toHaveTextContent("locked out");
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(0);
  });

  it("turning on with 0 active keys warns that every client is locked out", async () => {
    calls = stubApi(routes(false));
    render(<RequireKeyCard activeKeys={0} />);
    fireEvent.click(await switchOf());

    const dialog = await screen.findByRole("dialog", { name: "Require an API key?" }, { timeout: TIMEOUT });
    expect(dialog).toHaveTextContent("Active database keys: 0");
    expect(dialog).toHaveTextContent("All clients will be locked out unless their keys come from HYSHYS_CLIENT_KEYS");
  });

  it("confirming calls the API with enabled true and reflects the saved state", async () => {
    calls = stubApi(
      routes(false, {
        "PUT /api/settings/require-key": () => ({ status: 200, body: { enabled: true, active_keys: 2 } }),
      }),
    );
    render(<RequireKeyCard activeKeys={2} />);
    fireEvent.click(await switchOf());
    fireEvent.click(await screen.findByRole("button", { name: "Turn on" }, { timeout: TIMEOUT }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument(), { timeout: TIMEOUT });
    expect(await switchOf()).toHaveAttribute("aria-checked", "true");
    const put = calls.find((c) => c.method === "PUT");
    expect(put?.path).toBe("/api/settings/require-key");
    expect(put?.body).toEqual({ enabled: true });
  });

  it("cancelling the confirmation leaves the switch off and sends nothing", async () => {
    calls = stubApi(routes(false));
    render(<RequireKeyCard activeKeys={2} />);
    fireEvent.click(await switchOf());
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }, { timeout: TIMEOUT }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument(), { timeout: TIMEOUT });
    expect(await switchOf()).toHaveAttribute("aria-checked", "false");
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(0);
  });

  it("turning off calls the API at once, without a dialog", async () => {
    calls = stubApi(
      routes(true, {
        "PUT /api/settings/require-key": () => ({ status: 200, body: { enabled: false } }),
      }),
    );
    render(<RequireKeyCard activeKeys={2} />);
    await waitFor(() => expect(screen.getByRole("switch", { name: "Require API key" })).toHaveAttribute("aria-checked", "true"), {
      timeout: TIMEOUT,
    });
    fireEvent.click(await switchOf());

    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true), { timeout: TIMEOUT });
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ enabled: false });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(await switchOf()).toHaveAttribute("aria-checked", "false");
  });
});
