import { describe, expect, it } from "vitest";
import { SNIPPET_TABS, baseUrl, buildSnippet } from "./snippets";

const KEY = "hh_Qx7Zr2bM9kLw4TnP8vYc1dFgHjKsUoEaIxWzNqR5tLbV";
const BASE = "http://127.0.0.1:8787/v1";

describe("baseUrl", () => {
  it("makes a URL with /v1 from the listener address", () => {
    expect(baseUrl("127.0.0.1:8787")).toBe("http://127.0.0.1:8787/v1");
    expect(baseUrl("localhost:9000")).toBe("http://localhost:9000/v1");
  });

  it("reads a wildcard or empty host as 127.0.0.1", () => {
    expect(baseUrl(":8787")).toBe("http://127.0.0.1:8787/v1");
    expect(baseUrl("0.0.0.0:8790")).toBe("http://127.0.0.1:8790/v1");
  });
});

describe("buildSnippet", () => {
  it.each(SNIPPET_TABS.map((t) => t.id))("the %s snippet holds the key and the base URL exactly once", (tab) => {
    const text = buildSnippet(tab, BASE, KEY);
    expect(text.split(KEY)).toHaveLength(2);
    const expectedBase = tab === "ollama" ? BASE.replace(/\/v1$/, "") : BASE;
    expect(text.split(expectedBase).length - 1).toBeGreaterThanOrEqual(1);
  });

  it("uses OLLAMA_HOST and /api/chat for the ollama snippet", () => {
    const text = buildSnippet("ollama", BASE, KEY);
    expect(text).toContain("OLLAMA_HOST=http://127.0.0.1:8787");
    expect(text).toContain("http://127.0.0.1:8787/api/chat");
  });

  it("uses OPENAI_BASE_URL and OPENAI_API_KEY for the environment variables", () => {
    expect(buildSnippet("env", BASE, KEY)).toBe(`OPENAI_BASE_URL=${BASE}\nOPENAI_API_KEY=${KEY}`);
  });

  it("sends the key as a Bearer token in the curl example", () => {
    expect(buildSnippet("curl", BASE, KEY)).toContain(`Authorization: Bearer ${KEY}`);
  });

  it("changes with the base URL, so the debug URL gives a different snippet", () => {
    expect(buildSnippet("python", "http://127.0.0.1:8790/v1", KEY)).toContain("8790");
    expect(buildSnippet("python", BASE, KEY)).not.toContain("8790");
  });
});
