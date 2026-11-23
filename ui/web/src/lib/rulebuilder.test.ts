import { describe, expect, it } from "vitest";
import {
  buildDrafts,
  coerceLabel,
  markersPattern,
  parseWords,
  prefixPattern,
  regexFromExample,
  suggestLabel,
  unsupportedSyntax,
  type BuilderInput,
} from "./rulebuilder";

const matches = (pattern: string | null, text: string) => {
  if (pattern === null) throw new Error("expected a pattern");
  return new RegExp(pattern).test(text);
};

const base: BuilderInput = {
  choice: "words",
  editing: false,
  name: "",
  label: "CODE",
  words: "",
  regex: "",
  startMarker: "",
  endMarker: "",
  prefix: "",
  minLength: "3",
  pattern: "",
};

describe("regexFromExample", () => {
  it("matches the same shape, and letters match in either case by design", () => {
    const re = regexFromExample("PROJ-1234");
    expect(matches(re, "PROJ-9876")).toBe(true);
    expect(matches(re, "proj-9876")).toBe(true);
    expect(matches(re, "PROJ 9876")).toBe(false);
  });

  it("does not match inside a longer digit run", () => {
    expect(matches(regexFromExample("PROJ-1234"), "PROJ-98765")).toBe(false);
  });

  it("builds letter and digit runs with exact lengths", () => {
    expect(regexFromExample("AB12")).toBe("\\b[A-Za-z]{2}\\d{2}\\b");
    expect(matches(regexFromExample("AB12"), "AB12")).toBe(true);
    expect(matches(regexFromExample("AB12"), "xAB12")).toBe(false);
    expect(matches(regexFromExample("AB12"), "AB123")).toBe(false);
  });

  it("escapes dots and parentheses", () => {
    const re = regexFromExample("v1.2 (beta)");
    expect(matches(re, "v1.2 (beta)")).toBe(true);
    expect(matches(re, "v1x2 (beta)")).toBe(false);
    expect(matches(re, "v1.2 beta")).toBe(false);
  });

  it("returns null for an empty or blank example", () => {
    expect(regexFromExample("")).toBeNull();
    expect(regexFromExample("   ")).toBeNull();
  });
});

describe("markersPattern", () => {
  it("matches text between the markers on one line and escapes them", () => {
    const re = markersPattern("<!--", "-->");
    expect(matches(re, "a <!-- secret --> b")).toBe(true);
    expect(matches(re, "<!-- one\ntwo -->")).toBe(false);
  });

  it("returns null when a marker is blank", () => {
    expect(markersPattern("", "-->")).toBeNull();
    expect(markersPattern("<!--", "  ")).toBeNull();
  });
});

describe("prefixPattern", () => {
  it("needs the minimum number of characters after the prefix", () => {
    const re = prefixPattern("sk-", 3);
    expect(matches(re, "key sk-abc123")).toBe(true);
    expect(matches(re, "sk-ab")).toBe(false);
  });

  it("adds a word boundary before a prefix that starts with a word character", () => {
    expect(matches(prefixPattern("sk-", 3), "xsk-abcdef")).toBe(false);
  });

  it("rejects an empty prefix or a bad length", () => {
    expect(prefixPattern("", 3)).toBeNull();
    expect(prefixPattern("sk", 0)).toBeNull();
    expect(prefixPattern("sk", 1.5)).toBeNull();
  });
});

describe("unsupportedSyntax", () => {
  it.each(["(?=x)", "(?!x)", "(?<=x)", "(?<!x)", "(?<a>x)", "(a)\\1"])("rejects %s", (pattern) => {
    expect(unsupportedSyntax(pattern)).not.toBeNull();
  });

  it.each(["(?i)abc", "\\(?=x\\)", "[(?=]", "\\\\1", "(?:x)"])("accepts %s", (pattern) => {
    expect(unsupportedSyntax(pattern)).toBeNull();
  });
});

describe("labels", () => {
  it("coerces typed text to A-Z 0-9 _, starting with a letter, at most 24 characters", () => {
    expect(coerceLabel("proj code-2")).toBe("PROJ_CODE_2");
    expect(coerceLabel("1abc")).toBe("ABC");
    expect(coerceLabel("a".repeat(30))).toHaveLength(24);
  });

  it("suggests a label from the name, or CUSTOM when nothing is usable", () => {
    expect(suggestLabel("Project Falcon")).toBe("PROJECT_FALCON");
    expect(suggestLabel("")).toBe("CUSTOM");
  });
});

describe("parseWords", () => {
  it("keeps one word per non-blank line and drops repeats", () => {
    expect(parseWords("Acme\n\n  Falcon \r\nacme").words).toEqual(["Acme", "Falcon"]);
  });

  it("rejects an empty list and more than 50 words", () => {
    expect(parseWords("  \n ").error).not.toBeNull();
    const many = Array.from({ length: 51 }, (_, i) => `word${i}`).join("\n");
    expect(parseWords(many).error).not.toBeNull();
  });
});

describe("buildDrafts", () => {
  it("makes one keyword rule per word, all with the same label", () => {
    const result = buildDrafts({ ...base, words: "Acme\nFalcon", label: "CODENAME" });
    expect(result.error).toBeNull();
    expect(result.drafts).toEqual([
      { name: "Acme", kind: "keyword", pattern: "Acme", label: "CODENAME" },
      { name: "Falcon", kind: "keyword", pattern: "Falcon", label: "CODENAME" },
    ]);
  });

  it("edits one word and keeps the typed name", () => {
    const result = buildDrafts({ ...base, editing: true, name: "Codename", words: "Falcon", label: "CODENAME" });
    expect(result.drafts).toEqual([{ name: "Codename", kind: "keyword", pattern: "Falcon", label: "CODENAME" }]);
  });

  it("refuses to edit more than one word at a time", () => {
    const result = buildDrafts({ ...base, editing: true, name: "x", words: "a\nb" });
    expect(result.error).not.toBeNull();
    expect(result.drafts).toEqual([]);
  });

  it("rejects a label the server would refuse", () => {
    expect(buildDrafts({ ...base, choice: "advanced", name: "x", pattern: "ab", label: "1X" }).error).not.toBeNull();
  });

  it("rejects an unsupported advanced pattern and accepts an inline flag", () => {
    const bad = buildDrafts({ ...base, choice: "advanced", name: "x", pattern: "(?=a)b" });
    expect(bad.error).not.toBeNull();
    const good = buildDrafts({ ...base, choice: "advanced", name: "x", pattern: "(?i)abc" });
    expect(good.drafts).toEqual([{ name: "x", kind: "regex", pattern: "(?i)abc", label: "CODE" }]);
  });
});
