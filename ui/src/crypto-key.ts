import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const VERSION = "v1";
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

const KEY_ERR = "HYSHYS_MASTER_KEY must be 32 bytes encoded as 64 hex characters or base64";

// Parses a 32-byte AES-256-GCM master key from 64 ASCII hex chars or base64.
// Unset/empty returns { key: null, error: null }. Errors never echo the input value.
export function parseMasterKey(raw: string | undefined): { key: Buffer | null; error: string | null } {
  const s = (raw ?? "").trim();
  if (s === "") return { key: null, error: null };
  if (s.length === KEY_BYTES * 2 && /^[0-9a-fA-F]+$/.test(s)) {
    const buf = Buffer.from(s, "hex");
    if (buf.length === KEY_BYTES) return { key: buf, error: null };
  }
  if (/^[A-Za-z0-9+/=_-]+$/.test(s)) {
    const normalized = s.replace(/-/g, "+").replace(/_/g, "/");
    const buf = Buffer.from(normalized, "base64");
    if (buf.length === KEY_BYTES) return { key: buf, error: null };
  }
  return { key: null, error: KEY_ERR };
}

// Encrypts plaintext with AES-256-GCM bound to upstreamId as AAD.
// Output format matches Go's internal/cryptokey: v1:<24-hex-nonce>:<hex-ciphertext-and-16-byte-tag>.
export function encryptUpstreamKey(masterKey: Buffer, upstreamId: string, plaintext: string, nonce?: Buffer): string {
  if (plaintext === "") return "";
  if (masterKey.length !== KEY_BYTES) throw new Error("HYSHYS_MASTER_KEY is not configured");
  const iv = nonce ?? randomBytes(NONCE_BYTES);
  if (iv.length !== NONCE_BYTES) throw new Error("invalid nonce length");
  const cipher = createCipheriv("aes-256-gcm", masterKey, iv);
  cipher.setAAD(Buffer.from(upstreamId, "utf8"));
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${VERSION}:${iv.toString("hex")}:${Buffer.concat([enc, tag]).toString("hex")}`;
}

export function decryptUpstreamKey(masterKey: Buffer, upstreamId: string, encoded: string): string {
  if (encoded === "") return "";
  if (masterKey.length !== KEY_BYTES) throw new Error("HYSHYS_MASTER_KEY is not configured");
  const parts = encoded.split(":");
  if (parts.length !== 3 || parts[0] !== VERSION) throw new Error("unsupported encrypted key format");
  const iv = Buffer.from(parts[1], "hex");
  const sealed = Buffer.from(parts[2], "hex");
  if (iv.length !== NONCE_BYTES || sealed.length < TAG_BYTES) throw new Error("invalid encrypted key payload");
  const ct = sealed.subarray(0, sealed.length - TAG_BYTES);
  const tag = sealed.subarray(sealed.length - TAG_BYTES);
  const decipher = createDecipheriv("aes-256-gcm", masterKey, iv);
  decipher.setAAD(Buffer.from(upstreamId, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
}
