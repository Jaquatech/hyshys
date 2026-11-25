import { describe, expect, it } from "vitest";
import { BUILTIN_LABEL_GROUPS, groupHits, groupOf } from "@/lib/label-groups";

// The labels of the 12 built-in detectors in internal/rules/detectors.go.
const BUILTIN_LABELS = [
  "EMAIL",
  "IPV4",
  "PRIVATE_KEY",
  "JWT",
  "API_KEY",
  "AWS_KEY",
  "SECRET",
  "IBAN",
  "CARD",
  "HETU",
  "BUSINESS_ID",
  "PHONE",
];

describe("label groups", () => {
  it("maps every built-in label to a group other than Your rules", () => {
    for (const label of BUILTIN_LABELS) {
      expect(BUILTIN_LABEL_GROUPS[label], label).toBeDefined();
      expect(groupOf(label), label).not.toBe("custom");
    }
  });

  it("sends unknown labels to Your rules", () => {
    expect(groupOf("CUSTOMER")).toBe("custom");
  });

  it("sums hits per group, orders labels by hits and leaves empty groups out", () => {
    const grouped = groupHits([
      { label: "PHONE", hits: 2 },
      { label: "EMAIL", hits: 5 },
      { label: "CUSTOMER", hits: 1 },
      { label: "IPV4", hits: 0 },
    ]);
    expect(grouped.map((g) => [g.group.id, g.hits])).toEqual([
      ["people", 7],
      ["custom", 1],
    ]);
    expect(grouped[0].labels.map((l) => l.label)).toEqual(["EMAIL", "PHONE"]);
  });
});
