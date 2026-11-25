import { api } from "./api";
import type { Role } from "./api-auth";

// User accounts, admins only (ui/src/routes/users.ts). Passwords are never returned.
export interface UserView {
  id: number;
  username: string;
  role: Role;
  disabled: boolean;
  created_at: string;
  last_login_at: string | null;
}

export interface UserPatch {
  role?: Role;
  disabled?: boolean;
  password?: string;
}

export const listUsers = () => api<UserView[]>("GET", "/users");
export const createUser = (username: string, password: string, role: Role) =>
  api<UserView>("POST", "/users", { username, password, role });
export const updateUser = (id: number, patch: UserPatch) => api<UserView>("PATCH", `/users/${id}`, patch);
export const deleteUser = (id: number) => api<void>("DELETE", `/users/${id}`);
