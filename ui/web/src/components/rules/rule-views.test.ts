import { describe, expect, it } from "vitest";
import type { Rule } from "@/lib/types";
import { effectiveFolded, parseFolded } from "@/lib/use-folded-groups";
import {
  countryOptions,
  filterRules,
  matchesView,
  ruleCountry,
  ruleName,
  ruleStatus,
  sameAsBuiltin,
  sortRules,
} from "./rule-inbox";

// ui14: list names, countries, search, the Packs chip and the status words.
const pack = (id: number, spec: string, country: string, over: Partial<Rule> = {}): Rule => ({
  id,
  name: spec,
  kind: "builtin",
  pattern: spec,
  label: "VAT",
  enabled: false,
  pack: `country-${country.toLowerCase()}`,
  country,
  category: "VAT",
  retired: false,
  display_name: null,
  title: null,
  ...over,
});

const rules: Rule[] = [
  { id: 1, name: "Email", kind: "builtin", pattern: "email", label: "EMAIL", enabled: true },
  { id: 10, name: "Personal ID (FI)", kind: "builtin", pattern: "hetu", label: "HETU", enabled: true },
  { id: 11, name: "Business ID (FI)", kind: "builtin", pattern: "ytunnus", label: "BUSINESS_ID", enabled: true },
  { id: 12, name: "Acme", kind: "keyword", pattern: "Acme", label: "CODENAME", enabled: true },
  pack(20, "fi.alv", "FI", { display_name: "VAT (FI)", title: "Finnish VAT number (ALV)" }),
  pack(21, "nl.btw", "NL", { display_name: "VAT (NL)", title: "Dutch VAT number (BTW)" }),
  pack(22, "eu.eori", "EU", { label: "EORI", category: "COMPANY_ID", display_name: "EORI (EU)", title: "EORI number" }),
  pack(23, "de.old", "DE", { retired: true }),
];

const names = (list: Rule[]) => list.map(ruleName);

describe("ruleName", () => {
  it("shows the display name when set, else the name", () => {
    expect(ruleName(rules[4])).toBe("VAT (FI)");
    expect(ruleName(rules[7])).toBe("de.old");
    expect(ruleName({ name: "Acme", display_name: "" })).toBe("Acme");
  });
});

describe("ruleCountry and countryOptions", () => {
  it("takes the pack country, FI for the hetu and ytunnus built-ins, EU for EU-wide rules", () => {
    expect(ruleCountry(rules[4])).toBe("FI");
    expect(ruleCountry(rules[6])).toBe("EU");
    expect(ruleCountry(rules[1])).toBe("FI");
    expect(ruleCountry(rules[2])).toBe("FI");
    expect(ruleCountry(rules[0])).toBeNull();
    expect(ruleCountry(rules[3])).toBeNull();
  });

  it("lists the countries present, once each", () => {
    expect(countryOptions(rules)).toEqual(["DE", "EU", "FI", "NL"]);
  });
});

describe("search, country and group", () => {
  const all = sortRules(rules);

  it("finds a rule by display name, title, spec id, label, pattern and country code", () => {
    expect(names(filterRules(all, "all", "VAT (NL)"))).toEqual(["VAT (NL)"]);
    expect(names(filterRules(all, "all", "dutch vat"))).toEqual(["VAT (NL)"]);
    expect(names(filterRules(all, "all", "nl.btw"))).toEqual(["VAT (NL)"]);
    expect(names(filterRules(all, "all", "eori"))).toEqual(["EORI (EU)"]);
    expect(names(filterRules(all, "all", "ytunnus"))).toEqual(["Business ID (FI)"]);
    // The country code: the pack rules of FI and the two Finnish built-ins.
    expect(names(filterRules(all, "all", "fi")).sort()).toEqual(
      ["Business ID (FI)", "Personal ID (FI)", "VAT (FI)"].sort(),
    );
  });

  it("combines the Country select with the search and the chips", () => {
    expect(names(filterRules(all, "all", "", { country: "FI", group: "" })).sort()).toEqual(
      ["Business ID (FI)", "Personal ID (FI)", "VAT (FI)"].sort(),
    );
    expect(names(filterRules(all, "packs", "", { country: "FI", group: "" }))).toEqual(["VAT (FI)"]);
    expect(names(filterRules(all, "all", "ytunnus", { country: "NL", group: "" }))).toEqual([]);
    expect(names(filterRules(all, "all", "", { country: "EU", group: "" }))).toEqual(["EORI (EU)"]);
  });

  it("the Group select uses the label, and the category for an unlisted pack label", () => {
    expect(names(filterRules(all, "all", "", { country: "", group: "company" })).sort()).toEqual(
      ["Business ID (FI)", "EORI (EU)", "VAT (FI)", "VAT (NL)", "de.old"].sort(),
    );
    expect(names(filterRules(all, "all", "", { country: "", group: "people" })).sort()).toEqual(
      ["Email", "Personal ID (FI)"].sort(),
    );
    expect(names(filterRules(all, "all", "", { country: "", group: "custom" }))).toEqual(["Acme"]);
    const odd = pack(30, "xx.thing", "NL", { label: "UNLISTED", category: "BANK" });
    expect(matchesView(odd, "", { country: "", group: "money" })).toBe(true);
  });

  it("Built-in shows only the non-pack built-ins; Packs shows the pack rules", () => {
    expect(names(filterRules(all, "builtin", "")).sort()).toEqual(["Business ID (FI)", "Email", "Personal ID (FI)"].sort());
    expect(names(filterRules(all, "packs", "")).sort()).toEqual(["EORI (EU)", "VAT (FI)", "VAT (NL)", "de.old"].sort());
    expect(names(filterRules(all, "custom", ""))).toEqual(["Acme"]);
  });
});

describe("ruleStatus", () => {
  const sets = [
    { name: "default", rule_ids: [20] },
    { name: "Finland", rule_ids: [20, 21] },
  ];

  it("On, In sets, Off and Retired, each with its own words", () => {
    expect(ruleStatus(rules[0], sets).text).toBe("On");
    expect(ruleStatus(rules[4], sets).text).toBe("In sets");
    expect(ruleStatus(rules[6], sets).text).toBe("Off");
    expect(ruleStatus(rules[7], sets).text).toBe("Retired");
    expect(ruleStatus({ ...rules[7], enabled: true }, sets).text).toBe("Retired");
  });

  it("is only Off when the rule sets are not loaded, or when only default holds the rule", () => {
    expect(ruleStatus(rules[4], null).text).toBe("Off");
    expect(ruleStatus(rules[4], [{ name: "default", rule_ids: [20] }]).text).toBe("Off");
    // A custom or built-in rule that is off is never "In sets".
    expect(ruleStatus({ ...rules[0], enabled: false }, sets).text).toBe("Off");
  });

  it("uses green, amber and grey, never red", () => {
    expect(ruleStatus(rules[0], sets).className).toContain("text-safe");
    expect(ruleStatus(rules[4], sets).className).toContain("text-warning");
    expect(ruleStatus(rules[6], sets).className).toContain("text-muted-foreground");
    expect(ruleStatus(rules[7], sets).className).toContain("text-muted-foreground");
    for (const r of rules) expect(ruleStatus(r, sets).className).not.toMatch(/destructive|raw|red/);
  });
});

describe("sameAsBuiltin", () => {
  it("is true for a pack rule whose display name is a built-in rule's name", () => {
    const hetu = pack(40, "fi.hetu", "FI", { display_name: "Personal ID (FI)", label: "HETU", category: "NATIONAL_ID" });
    expect(sameAsBuiltin(hetu, rules)).toBe(true);
    expect(sameAsBuiltin(rules[4], rules)).toBe(false);
    expect(sameAsBuiltin(rules[1], rules)).toBe(false);
  });
});

describe("folded groups", () => {
  it("reads only a list of known group ids and ignores anything else", () => {
    expect([...parseFolded('["money","company"]')]).toEqual(["money", "company"]);
    expect([...parseFolded('["money","nope",3]')]).toEqual(["money"]);
    expect(parseFolded("not json").size).toBe(0);
    expect(parseFolded('{"a":1}').size).toBe(0);
    expect(parseFolded(null).size).toBe(0);
  });

  it("shows everything while a search or filter is active", () => {
    const folded = new Set(["money" as const]);
    expect(effectiveFolded(folded, false).has("money")).toBe(true);
    expect(effectiveFolded(folded, true).size).toBe(0);
  });
});
