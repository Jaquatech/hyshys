import { api } from "./api";

// Sign-in calls (ui/src/routes/auth.ts). The API answers 401 for a wrong login and 429 when locked out.
export type Role = "admin" | "viewer";

export interface AuthUser {
  id: number;
  username: string;
  role: Role;
}

export interface AuthStatus {
  setup_required: boolean;
  user: AuthUser | null;
}

export const getAuthStatus = () => api<AuthStatus>("GET", "/auth/status");
export const login = (username: string, password: string) =>
  api<{ user: AuthUser }>("POST", "/auth/login", { username, password });
export const setupFirstAdmin = (username: string, password: string) =>
  api<{ user: AuthUser }>("POST", "/auth/setup", { username, password });
export const logout = () => api<void>("POST", "/auth/logout");
export const changeOwnPassword = (current: string, next: string) =>
  api<void>("POST", "/auth/password", { current, new: next });
