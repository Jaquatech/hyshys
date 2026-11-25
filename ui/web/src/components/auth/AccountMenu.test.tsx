import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountMenu } from "./AccountMenu";
import { AuthProvider } from "./auth-context";
import { stubApi, type Call, type Reply } from "@/components/rules/test-helpers";

const TIMEOUT = 5000;

type Routes = Record<string, (body: unknown) => Reply>;

function routes(extra: Routes = {}): Routes {
  return {
    "GET /api/auth/status": () => ({
      status: 200,
      body: { setup_required: false, user: { id: 1, username: "alice", role: "admin" } },
    }),
    ...extra,
  };
}

function renderMenu() {
  return render(
    <AuthProvider>
      <AccountMenu />
    </AuthProvider>,
  );
}

// Opens the menu, then one of its items.
async function openItem(name: string) {
  fireEvent.click(await screen.findByRole("button", { name: "Account of alice" }, { timeout: TIMEOUT }));
  fireEvent.click(screen.getByRole("menuitem", { name }));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("account menu", () => {
  it("shows the username and role, and offers Change password and Sign out", async () => {
    stubApi(routes());
    renderMenu();

    fireEvent.click(await screen.findByRole("button", { name: "Account of alice" }, { timeout: TIMEOUT }));

    const menu = screen.getByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "Change password" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Sign out" })).toBeInTheDocument();
    expect(screen.getByText("admin")).toBeInTheDocument();
  });

  it("checks the change-password form before calling the API", async () => {
    const calls: Call[] = [];
    stubApi(
      routes({
        "POST /api/auth/password": (body) => {
          calls.push({ method: "POST", path: "/api/auth/password", body });
          return { status: 204 };
        },
      }),
    );
    renderMenu();
    await openItem("Change password");
    const dialog = await screen.findByRole("dialog", undefined, { timeout: TIMEOUT });

    fireEvent.click(within(dialog).getByRole("button", { name: "Change password" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Enter your current password.");

    fireEvent.change(within(dialog).getByLabelText("Current password"), { target: { value: "old-password-1" } });
    fireEvent.change(within(dialog).getByLabelText("New password"), { target: { value: "short" } });
    fireEvent.change(within(dialog).getByLabelText("Repeat new password"), { target: { value: "short" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Change password" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Password must be 10 to 200 characters.");

    fireEvent.change(within(dialog).getByLabelText("New password"), { target: { value: "brand-new-pass-2" } });
    fireEvent.change(within(dialog).getByLabelText("Repeat new password"), { target: { value: "brand-new-pass-3" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Change password" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("The two passwords do not match.");
    expect(calls).toHaveLength(0);
  });

  it("changes the password and reports success", async () => {
    const calls: Call[] = [];
    stubApi(
      routes({
        "POST /api/auth/password": (body) => {
          calls.push({ method: "POST", path: "/api/auth/password", body });
          return { status: 204 };
        },
      }),
    );
    renderMenu();
    await openItem("Change password");
    const dialog = await screen.findByRole("dialog", undefined, { timeout: TIMEOUT });

    fireEvent.change(within(dialog).getByLabelText("Current password"), { target: { value: "old-password-1" } });
    fireEvent.change(within(dialog).getByLabelText("New password"), { target: { value: "brand-new-pass-2" } });
    fireEvent.change(within(dialog).getByLabelText("Repeat new password"), { target: { value: "brand-new-pass-2" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Change password" }));

    expect(await within(dialog).findByText("Password changed", undefined, { timeout: TIMEOUT })).toBeInTheDocument();
    expect(calls[0]?.body).toEqual({ current: "old-password-1", new: "brand-new-pass-2" });
  });

  it("shows the API's message when the current password is wrong", async () => {
    stubApi(
      routes({
        "POST /api/auth/password": () => ({ status: 400, body: { error: "current password is not correct" } }),
      }),
    );
    renderMenu();
    await openItem("Change password");
    const dialog = await screen.findByRole("dialog", undefined, { timeout: TIMEOUT });

    fireEvent.change(within(dialog).getByLabelText("Current password"), { target: { value: "wrong-password-1" } });
    fireEvent.change(within(dialog).getByLabelText("New password"), { target: { value: "brand-new-pass-2" } });
    fireEvent.change(within(dialog).getByLabelText("Repeat new password"), { target: { value: "brand-new-pass-2" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Change password" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("current password is not correct");
  });

  it("signs out through the API and hides itself", async () => {
    const calls: Call[] = [];
    stubApi(
      routes({
        "POST /api/auth/logout": () => {
          calls.push({ method: "POST", path: "/api/auth/logout", body: undefined });
          return { status: 204 };
        },
      }),
    );
    renderMenu();
    await openItem("Sign out");

    await waitFor(() => expect(calls).toHaveLength(1), { timeout: TIMEOUT });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Account of alice" })).not.toBeInTheDocument(), {
      timeout: TIMEOUT,
    });
  });
});
