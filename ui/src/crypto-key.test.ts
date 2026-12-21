import { test } from "node:test";
import assert from "node:assert/strict";
import { decryptUpstreamKey, encryptUpstreamKey, parseMasterKey } from "./crypto-key.js";

const VECTOR_KEY_HEX = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
const VECTOR_NONCE_HEX = "a0a1a2a3a4a5a6a7a8a9aaab";
const VECTOR_AAD = "ollama-cloud";
const VECTOR_PLAIN = "fictional-upstream-key-42";
// Produced by Go's internal/cryptokey TestSharedVectorAndRoundTrip.
const VECTOR_CIPHERTEXT =
  "v1:a0a1a2a3a4a5a6a7a8a9aaab:80711f592ca46cde0e48f2a3740eb2bb11c1747bf7ce6f58aed5563dc4658e64e6467c8495263b7a7a";

test("parseMasterKey accepts empty, hex and base64, rejects invalid without echoing", () => {
  assert.deepEqual(parseMasterKey(undefined), { key: null, error: null });
  assert.deepEqual(parseMasterKey("  "), { key: null, error: null });

  const hex = parseMasterKey(VECTOR_KEY_HEX.toUpperCase());
  assert.equal(hex.error, null);
  assert.equal(hex.key?.length, 32);

  const b64 = parseMasterKey(Buffer.from(VECTOR_KEY_HEX, "hex").toString("base64"));
  assert.equal(b64.error, null);
  assert.deepEqual(b64.key, hex.key);

  const bad = parseMasterKey("my-invalid-secret-value");
  assert.equal(bad.key, null);
  assert.ok(bad.error && !bad.error.includes("my-invalid-secret-value"));
});

test("shared Go/Node AES-256-GCM vector matches byte-for-byte", () => {
  const { key } = parseMasterKey(VECTOR_KEY_HEX);
  assert.ok(key);
  const nonce = Buffer.from(VECTOR_NONCE_HEX, "hex");
  const enc = encryptUpstreamKey(key, VECTOR_AAD, VECTOR_PLAIN, nonce);
  assert.equal(enc, VECTOR_CIPHERTEXT);
  assert.equal(decryptUpstreamKey(key, VECTOR_AAD, VECTOR_CIPHERTEXT), VECTOR_PLAIN);
  assert.throws(() => decryptUpstreamKey(key, "other-upstream", VECTOR_CIPHERTEXT));
});
