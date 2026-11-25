// Admin accounts: validation, row shapes and the public views. The API never returns password_hash.
import { badRequest } from "../http.js";
import { passwordProblem } from "./password.js";

export const ROLES = ["admin", "viewer"] as const;
export type Role = (typeof ROLES)[number];

const USERNAME_RE = /^[A-Za-z0-9._@-]{1,64}$/;

// What the UI knows about the signed-in user.
export interface AuthUser {
  id: number;
  username: string;
  role: Role;
}

export interface UserRow {
  id: number;
  username: string;
  password_hash: string;
  role: Role;
  disabled: number;
  created_at: string;
  last_login_at: string | null;
}

export interface UserView {
  id: number;
  username: string;
  role: Role;
  disabled: boolean;
  created_at: string;
  last_login_at: string | null;
}

// Columns for every user read that goes out over the API (no hash).
export const USER_COLUMNS = "id, username, role, disabled, created_at, last_login_at";

export function validateUsername(v: unknown): string {
  if (typeof v !== "string" || !USERNAME_RE.test(v)) {
    throw badRequest("username must be 1 to 64 characters: letters, digits, . _ - or @");
  }
  return v;
}

export function validatePassword(v: unknown): string {
  const problem = passwordProblem(v);
  if (problem !== null) throw badRequest(problem);
  return v as string;
}

export function validateRole(v: unknown): Role {
  if (typeof v !== "string" || !(ROLES as readonly string[]).includes(v)) {
    throw badRequest("role must be admin or viewer");
  }
  return v as Role;
}

export function authUser(row: { id: number; username: string; role: string }): AuthUser {
  return { id: row.id, username: row.username, role: row.role as Role };
}

export function userView(row: Omit<UserRow, "password_hash">): UserView {
  return {
    id: row.id,
    username: row.username,
    role: row.role,
    disabled: row.disabled === 1,
    created_at: row.created_at,
    last_login_at: row.last_login_at,
  };
}
