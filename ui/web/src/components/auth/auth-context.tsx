import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  changeOwnPassword,
  getAuthStatus,
  login as apiLogin,
  logout as apiLogout,
  setupFirstAdmin,
  type AuthUser,
} from "@/lib/api-auth";
import { setUnauthorizedHandler } from "@/lib/api";

// The tooltip on write buttons that a viewer may not use. The API answers 403 for them anyway.
export const READ_ONLY_TIP = "Viewer role: read only";

export interface AuthValue {
  // True until the first status answer arrives.
  loading: boolean;
  // Set when the status call failed (the admin API is not reachable).
  loadError: string | null;
  // No users yet: sign-in is off and the app works as before.
  setupRequired: boolean;
  user: AuthUser | null;
  // False only for a signed-in viewer. With no users (or no sign-in) everything is writable.
  canWrite: boolean;
  reload: () => Promise<void>;
  signIn: (username: string, password: string) => Promise<void>;
  setUpFirstAdmin: (username: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  changePassword: (current: string, next: string) => Promise<void>;
}

const NOOP = async () => {};

// Without a provider (the page tests): no users, so everything is shown and writable.
const DEFAULT_VALUE: AuthValue = {
  loading: false,
  loadError: null,
  setupRequired: false,
  user: null,
  canWrite: true,
  reload: NOOP,
  signIn: NOOP,
  setUpFirstAdmin: NOOP,
  signOut: NOOP,
  changePassword: NOOP,
};

const AuthContext = createContext<AuthValue>(DEFAULT_VALUE);

interface AuthState {
  loading: boolean;
  loadError: string | null;
  setupRequired: boolean;
  user: AuthUser | null;
}

// Holds the sign-in state for the whole app. Reads GET /api/auth/status on start; any 401 from another call
// clears the user, which shows the sign-in page again.
export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ loading: true, loadError: null, setupRequired: false, user: null });

  const reload = useCallback(async () => {
    try {
      const status = await getAuthStatus();
      setState({ loading: false, loadError: null, setupRequired: status.setup_required, user: status.user });
    } catch (err) {
      const loadError = err instanceof Error ? err.message : "Something went wrong";
      setState((prev) => ({ ...prev, loading: false, loadError }));
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    setUnauthorizedHandler(() => setState((prev) => ({ ...prev, user: null })));
    return () => setUnauthorizedHandler(null);
  }, []);

  const value = useMemo<AuthValue>(
    () => ({
      ...state,
      canWrite: state.user === null || state.user.role === "admin",
      reload,
      signIn: async (username, password) => {
        const { user } = await apiLogin(username, password);
        setState((prev) => ({ ...prev, user }));
      },
      setUpFirstAdmin: async (username, password) => {
        const { user } = await setupFirstAdmin(username, password);
        setState({ loading: false, loadError: null, setupRequired: false, user });
      },
      signOut: async () => {
        try {
          await apiLogout();
        } finally {
          setState((prev) => ({ ...prev, user: null }));
        }
      },
      changePassword: async (current, next) => {
        await changeOwnPassword(current, next);
      },
    }),
    [state, reload],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  return useContext(AuthContext);
}

// True when the write buttons may be used: everyone with no users, admins, not viewers.
export function useCanWrite(): boolean {
  return useContext(AuthContext).canWrite;
}
