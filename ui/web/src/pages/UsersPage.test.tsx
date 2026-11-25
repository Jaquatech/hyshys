import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UsersPage } from "./UsersPage";
import { AuthProvider } from "@/components/auth/auth-context";
import { stubApi, type Call, type Reply } from "@/components/rules/test-helpers";
import type { AuthStatus } from "@/lib/api-auth";
import type { UserView } from "@/lib/api-users";

const TIMEOUT = 5000;

const USERS: UserView[] = [
  {
    id: 1,
    username: "alice",
    role: "admin",
    disabled: false,
    created_at: "2026-11-01 10:00:00",
    last_login_at: "2026-11-25 09:00:00",
  },
  { id: 2, username: "bob", role: "viewer", disabled: false, created_at: "2026-11-02 10:00:00", last_login_at: null },
];

const ALICE = { id: 1, username: "alice", role: "admin" as const };

type Routes = Record<string, (body: unknown) => Reply>;

function routes(status: AuthStatus, extra: Routes = {}): Routes {
  return {
    "GET /api/auth/status": () => ({ status: 200, body: status }),
    "GET /api/users": () => ({ status: 200, body: USERS }),
    ...extra,
  };
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/users"]}>
      <AuthProvider>
        <UsersPage />
      </AuthProvider>
    </MemoryRouter>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Users page as admin", () => {
  it("lists the users, marks your own row and disables its Delete and Disable buttons", async () => {
    stubApi(routes({ setup_required: false, user: ALICE }));
    renderPage();

    const table = await screen.findByRole("table", { name: "Users" }, { timeout: TIMEOUT });
    expect(within(table).getByText("bob")).toBeInTheDocument();
    expect(within(table).getByText("you")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete alice" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Disable alice" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Delete bob" })).toBeEnabled();
    expect(screen.getByText("never")).toBeInTheDocument();
  });

  it("creates a user from the New user dialog", async () => {
    const calls: Call[] = [];
    stubApi(
      routes(
        { setup_required: false, user: ALICE },
        {
          "POST /api/users": (body) => {
            calls.push({ method: "POST", path: "/api/users", body });
            return { status: 201, body: { id: 3, username: "carol", role: "viewer", disabled: false, created_at: "2026-11-25 10:00:00", last_login_at: null } };
          },
        },
      ),
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "New user" }, { timeout: TIMEOUT }));
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "carol" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "long-enough-pass" } });
    fireEvent.click(screen.getByRole("button", { name: "Create user" }));

    await waitFor(() => expect(calls).toHaveLength(1), { timeout: TIMEOUT });
    expect(calls[0]?.body).toEqual({ username: "carol", password: "long-enough-pass", role: "viewer" });
  });

  it("disables another user", async () => {
    const calls: Call[] = [];
    stubApi(
      routes(
        { setup_required: false, user: ALICE },
        {
          "PATCH /api/users/2": (body) => {
            calls.push({ method: "PATCH", path: "/api/users/2", body });
            return { status: 200, body: { ...USERS[1], disabled: true } };
          },
        },
      ),
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Disable bob" }, { timeout: TIMEOUT }));

    await waitFor(() => expect(calls).toHaveLength(1), { timeout: TIMEOUT });
    expect(calls[0]?.body).toEqual({ disabled: true });
  });

  it("deletes a user only after the confirmation", async () => {
    const calls: Call[] = [];
    stubApi(
      routes(
        { setup_required: false, user: ALICE },
        {
          "DELETE /api/users/2": () => {
            calls.push({ method: "DELETE", path: "/api/users/2", body: undefined });
            return { status: 204 };
          },
        },
      ),
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Delete bob" }, { timeout: TIMEOUT }));
    const dialog = await screen.findByRole("dialog", undefined, { timeout: TIMEOUT });
    expect(within(dialog).getByText(/This can not be undone/)).toBeInTheDocument();
    expect(calls).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete user" }));

    await waitFor(() => expect(calls).toHaveLength(1), { timeout: TIMEOUT });
  });

  it("shows the API's 409 message as a notice when the last admin is protected", async () => {
    stubApi(
      routes(
        { setup_required: false, user: ALICE },
        {
          "PATCH /api/users/1": () => ({
            status: 409,
            body: { error: "the last active admin can not be demoted" },
          }),
        },
      ),
    );
    renderPage();

    const select = await screen.findByRole("combobox", { name: "Role of alice" }, { timeout: TIMEOUT });
    fireEvent.change(select, { target: { value: "viewer" } });

    expect(await screen.findByRole("alert", undefined, { timeout: TIMEOUT })).toHaveTextContent(
      "the last active admin can not be demoted",
    );
  });
});

describe("Users page as viewer", () => {
  it("shows only the notice, not the table", async () => {
    stubApi(routes({ setup_required: false, user: { id: 2, username: "bob", role: "viewer" } }));
    renderPage();

    expect(await screen.findByText("Only admins can manage users.", undefined, { timeout: TIMEOUT })).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "Users" })).not.toBeInTheDocument();
  });
});

describe("Users page with no users yet", () => {
  it("creates the first admin with the setup call and then shows the table", async () => {
    const calls: Call[] = [];
    let signedIn = false;
    stubApi(
      routes(
        { setup_required: true, user: null },
        {
          "POST /api/auth/setup": (body) => {
            calls.push({ method: "POST", path: "/api/auth/setup", body });
            signedIn = true;
            return { status: 201, body: { user: ALICE } };
          },
        },
      ),
    );
    renderPage();

    await screen.findByRole("heading", { name: "Create first admin" }, { timeout: TIMEOUT });
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "alice" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "long-enough-pass" } });
    fireEvent.change(screen.getByLabelText("Repeat password"), { target: { value: "long-enough-pass" } });
    fireEvent.click(screen.getByRole("button", { name: "Create first admin" }));

    expect(await screen.findByRole("table", { name: "Users" }, { timeout: TIMEOUT })).toBeInTheDocument();
    expect(signedIn).toBe(true);
    expect(calls[0]?.body).toEqual({ username: "alice", password: "long-enough-pass" });
  });

  it("checks the repeated password before calling the API", async () => {
    const calls: Call[] = [];
    stubApi(
      routes(
        { setup_required: true, user: null },
        {
          "POST /api/auth/setup": (body) => {
            calls.push({ method: "POST", path: "/api/auth/setup", body });
            return { status: 201, body: { user: ALICE } };
          },
        },
      ),
    );
    renderPage();

    await screen.findByRole("heading", { name: "Create first admin" }, { timeout: TIMEOUT });
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "alice" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "long-enough-pass" } });
    fireEvent.change(screen.getByLabelText("Repeat password"), { target: { value: "another-pass-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Create first admin" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("The two passwords do not match.");
    expect(calls).toHaveLength(0);
  });
});
