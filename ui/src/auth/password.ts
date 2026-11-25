// Password hashing for admin accounts: scrypt with a random salt, stored as "scrypt$N$r$p$salt$hash" (base64).
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const N = 16384;
const R = 8;
const P = 1;
const SALT_BYTES = 16;
const KEY_BYTES = 64;
const MAX_MEM = 64 * 1024 * 1024;
export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 200;

function derive(password: string, salt: Buffer, keyLength: number, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyLength, { N: n, r, p, maxmem: MAX_MEM }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

// Hashes a password that already passed validatePassword. Async, so the event loop keeps serving requests.
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await derive(password, salt, KEY_BYTES, N, R, P);
  return `scrypt$${N}$${R}$${P}$${salt.toString("base64")}$${key.toString("base64")}`;
}

// Checks a password against a stored hash in constant time. A malformed stored value is a mismatch.
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [n, r, p] = parts.slice(1, 4).map(Number);
  const salt = Buffer.from(parts[4], "base64");
  const expected = Buffer.from(parts[5], "base64");
  if (![n, r, p].every(Number.isSafeInteger) || expected.length === 0 || salt.length === 0) return false;
  try {
    const actual = await derive(password, salt, expected.length, n, r, p);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

// Length check in characters (code points), so an emoji counts as one.
export function passwordProblem(password: unknown): string | null {
  if (typeof password !== "string") return `password must be text of ${PASSWORD_MIN} to ${PASSWORD_MAX} characters`;
  const length = Array.from(password).length;
  if (length < PASSWORD_MIN || length > PASSWORD_MAX) {
    return `password must be ${PASSWORD_MIN} to ${PASSWORD_MAX} characters`;
  }
  return null;
}

let dummy: Promise<string> | undefined;

// A hash of a throwaway value. Login checks it for unknown users so they take as long as known ones.
export function dummyHash(): Promise<string> {
  dummy ??= hashPassword("unused-placeholder-password");
  return dummy;
}
