import { describe, expect, it } from "vitest";
import type { ClientKey, ClientOverview } from "@/lib/api-client-keys";
import { AVATAR_TONES, avatarInitial, avatarTone, headerOnlyCount, identityOf, nameHash, sparklinePoints } from "./clients-model";

const key = (over: Partial<ClientKey> = {}): ClientKey => ({
  id: 1,
  label: "",
  prefix: "hh_abcde",
  created_at: "2026-11-25 10:00:00",
  last_used_at: null,
  revoked_at: null,
  ...over,
});

const client = (name: string, keys: ClientKey[] = []): ClientOverview => ({
  name,
  rule_set: "default",
  requests_24h: 0,
  hourly: Array<number>(24).fill(0),
  last_used_at: null,
  keys,
});

describe("avatar colour", () => {
  it("is the same for the same name, every time", () => {
    expect(nameHash("agentdesk")).toBe(nameHash("agentdesk"));
    expect(avatarTone("agentdesk")).toBe(avatarTone("agentdesk"));
    // Pinned: a change of the hash would recolour every client.
    expect(nameHash("agentdesk")).toBe(nameHash("agentdesk".slice()));
    expect(nameHash("a")).toBe(0xe40c292c);
  });

  it("is always one of the token tones and uses no raw colour", () => {
    for (const name of ["cli", "agentdesk", "x", "Zoë", "a.b-c_d", "0"]) {
      expect(AVATAR_TONES).toContain(avatarTone(name));
    }
    for (const tone of AVATAR_TONES) expect(tone).not.toMatch(/#[0-9a-f]{3,8}/i);
  });

  it("spreads different names over more than one tone", () => {
    const tones = new Set(["a", "b", "c", "d", "e", "f", "g", "h", "cli", "bot"].map(avatarTone));
    expect(tones.size).toBeGreaterThan(1);
  });

  it("takes the upper-case first letter, or ? for an empty name", () => {
    expect(avatarInitial("agentdesk")).toBe("A");
    expect(avatarInitial("")).toBe("?");
  });
});

describe("identity", () => {
  it("is Proxy key with an active key and Header only without one or with revoked keys only", () => {
    expect(identityOf(client("a", [key()]))).toBe("key");
    expect(identityOf(client("b"))).toBe("header");
    expect(identityOf(client("c", [key({ revoked_at: "2026-11-26 10:00:00" })]))).toBe("header");
  });

  it("counts the clients Require API key would refuse", () => {
    expect(headerOnlyCount([client("a", [key()]), client("b"), client("c")])).toBe(2);
    expect(headerOnlyCount([])).toBe(0);
  });
});

describe("sparklinePoints", () => {
  it("scales to the box, highest value at the top", () => {
    expect(sparklinePoints([0, 5, 10], 20, 10)).toBe("0,10 10,5 20,0");
  });

  it("draws a flat series at the bottom and nothing for an empty one", () => {
    expect(sparklinePoints([0, 0, 0], 20, 10)).toBe("0,10 10,10 20,10");
    expect(sparklinePoints([], 20, 10)).toBe("");
  });
});
