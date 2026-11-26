import { describe, expect, it } from "vitest";
import { activeKeys, clientNameError, keyName, labelError, lastUsedText, prefixText } from "./clients-model";
import type { ClientKey, ClientOverview } from "@/lib/api-client-keys";

const key = (over: Partial<ClientKey> = {}): ClientKey => ({
  id: 1,
  label: "",
  prefix: "hh_abcde",
  created_at: "2026-11-01 10:00:00",
  last_used_at: null,
  revoked_at: null,
  ...over,
});

describe("clientNameError", () => {
  it.each(["web", "agent.desk_1", "a-b", "A".repeat(64), " web "])("accepts %j", (name) => {
    expect(clientNameError(name)).toBeNull();
  });

  it.each(["", "   ", "A".repeat(65), "bad name", "semi;colon", "slash/name", "ümlaut"])("rejects %j", (name) => {
    expect(clientNameError(name)).not.toBeNull();
  });
});

describe("labelError", () => {
  it("allows up to 64 characters", () => {
    expect(labelError("x".repeat(64))).toBeNull();
    expect(labelError("x".repeat(65))).not.toBeNull();
  });
});

describe("activeKeys", () => {
  it("leaves out revoked keys and keeps the order", () => {
    const client: ClientOverview = {
      name: "web",
      rule_set: "default",
      requests_24h: 0,
      hourly: Array<number>(24).fill(0),
      last_used_at: null,
      keys: [
        key({ id: 3 }),
        key({ id: 2, revoked_at: "2026-11-02 10:00:00" }),
        key({ id: 1 }),
      ],
    };
    expect(activeKeys(client).map((k) => k.id)).toEqual([3, 1]);
  });
});

describe("display text", () => {
  it("shows the prefix with an ellipsis", () => {
    expect(prefixText("hh_abcde")).toBe("hh_abcde…");
  });

  it("says never when there was no use, and a relative time otherwise", () => {
    expect(lastUsedText(null)).toBe("never");
    expect(lastUsedText("2026-11-25 10:00:00", Date.parse("2026-11-25T10:02:00Z"))).toBe("2 min ago");
  });

  it("names a key by its label, else its prefix", () => {
    expect(keyName(key({ label: "laptop" }))).toBe("laptop");
    expect(keyName(key())).toBe("hh_abcde…");
  });
});
