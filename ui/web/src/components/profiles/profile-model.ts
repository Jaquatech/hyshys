import type { PackSummary, PreviewRuleInput, ResolutionView, Sensitivity } from "@/lib/api-profiles";
import type { Rule } from "@/lib/types";

export type CountryRegion = "EU" | "EEA" | "Other";

export interface CountryOption {
  code: string;
  name: string;
  region: CountryRegion;
  ruleCount: number;
  hasCountryPack: boolean;
  countryPackId: string | null;
}

const EU_CODES = new Set([
  "AT",
  "BE",
  "BG",
  "HR",
  "CY",
  "CZ",
  "DK",
  "EE",
  "FI",
  "FR",
  "DE",
  "GR",
  "EL",
  "HU",
  "IE",
  "IT",
  "LV",
  "LT",
  "LU",
  "MT",
  "NL",
  "PL",
  "PT",
  "RO",
  "SK",
  "SI",
  "ES",
  "SE",
]);

const EEA_CODES = new Set(["IS", "LI", "NO"]);

const COUNTRY_NAMES: Record<string, string> = {
  AT: "Austria",
  BE: "Belgium",
  BG: "Bulgaria",
  CH: "Switzerland",
  CY: "Cyprus",
  CZ: "Czechia",
  DE: "Germany",
  DK: "Denmark",
  EE: "Estonia",
  EL: "Greece",
  ES: "Spain",
  EU: "EU core",
  FI: "Finland",
  FR: "France",
  GB: "United Kingdom",
  GR: "Greece",
  HR: "Croatia",
  HU: "Hungary",
  IE: "Ireland",
  IS: "Iceland",
  IT: "Italy",
  LI: "Liechtenstein",
  LT: "Lithuania",
  LU: "Luxembourg",
  LV: "Latvia",
  MT: "Malta",
  NL: "Netherlands",
  NO: "Norway",
  PL: "Poland",
  PT: "Portugal",
  RO: "Romania",
  SE: "Sweden",
  SI: "Slovenia",
  SK: "Slovakia",
  XI: "Northern Ireland",
  XK: "Kosovo",
};

export const CATEGORY_LABELS: Record<string, string> = {
  NATIONAL_ID: "National ID",
  TAX_ID: "Tax ID",
  VAT: "VAT",
  COMPANY_ID: "Company ID",
  SOCIAL_SECURITY: "Social security",
  HEALTH_ID: "Health ID",
  IBAN: "Bank / IBAN",
  BANK_ACCOUNT: "Bank account",
  PAYMENT: "Payment",
  DOCUMENT: "Document",
  ADDRESS: "Address",
  PHONE: "Phone",
  OTHER: "Other",
};

export function countryName(code: string): string {
  return COUNTRY_NAMES[code] ?? code;
}

export function countryRegion(code: string): CountryRegion {
  if (EU_CODES.has(code)) return "EU";
  if (EEA_CODES.has(code)) return "EEA";
  return "Other";
}

export function categoryLabel(category: string): string {
  return CATEGORY_LABELS[category] ?? category;
}

export function buildCountryOptions(packs: readonly PackSummary[]): CountryOption[] {
  const map = new Map<string, CountryOption>();
  const ensure = (code: string): CountryOption => {
    const existing = map.get(code);
    if (existing) return existing;
    const opt: CountryOption = {
      code,
      name: countryName(code),
      region: countryRegion(code),
      ruleCount: 0,
      hasCountryPack: false,
      countryPackId: null,
    };
    map.set(code, opt);
    return opt;
  };

  for (const pack of packs) {
    for (const [code, count] of Object.entries(pack.by_country ?? {})) {
      if (code === "EU") continue;
      ensure(code).ruleCount += count;
    }
    if (pack.kind === "country") {
      for (const code of pack.countries ?? []) {
        if (code === "EU") continue;
        const opt = ensure(code);
        opt.hasCountryPack = true;
        if (!opt.countryPackId) opt.countryPackId = pack.pack;
      }
    }
  }

  const order: Record<CountryRegion, number> = { EU: 0, EEA: 1, Other: 2 };
  return [...map.values()].sort(
    (a, b) =>
      order[a.region] - order[b.region] ||
      Number(b.hasCountryPack) - Number(a.hasCountryPack) ||
      a.name.localeCompare(b.name),
  );
}

export interface DataDomain {
  id: "hr" | "insurance" | "finance" | "health" | "legal" | "public";
  label: string;
  purpose: string;
  specialCategory?: boolean;
}

export const DATA_DOMAINS: DataDomain[] = [
  { id: "hr", label: "HR", purpose: "Employee records, payroll, recruitment, and staff identifiers." },
  { id: "insurance", label: "Insurance", purpose: "Policy numbers, claims, beneficiaries, and underwriting." },
  { id: "finance", label: "Finance", purpose: "Bank accounts, invoices, tax IDs, and company identifiers." },
  {
    id: "health",
    label: "Health",
    purpose: "Patient notes, referrals, and medical identifiers.",
    specialCategory: true,
  },
  { id: "legal", label: "Legal", purpose: "Contracts, case files, and client correspondence." },
  { id: "public", label: "Public sector", purpose: "Citizen services, registries, and public administration." },
];

export interface SensitivityRow {
  id: Sensitivity;
  label: string;
  high: string;
  medium: string;
  low: string;
  intendedFor: string;
}

export const SENSITIVITY_ROWS: SensitivityRow[] = [
  {
    id: "strict",
    label: "Strict",
    high: "On",
    medium: "On without keyword",
    low: "Needs keyword",
    intendedFor: "HR, health, legal, public sector",
  },
  {
    id: "balanced",
    label: "Balanced",
    high: "On",
    medium: "Needs keyword",
    low: "Needs keyword",
    intendedFor: "General business use (default)",
  },
  {
    id: "quiet",
    label: "Quiet",
    high: "On",
    medium: "2 keywords or field name",
    low: "Off",
    intendedFor: "Developer tools, log analysis",
  },
];

export function suggestProfileName(countries: readonly string[], domains: readonly string[]): string {
  const cc = countries.slice(0, 3).map((c) => c.toLowerCase());
  const dd = domains.slice(0, 2).map((d) => d.toLowerCase());
  if (cc.length === 0 && dd.length === 0) return "company-profile";
  if (dd.length === 0) return `office-${cc.join("-")}`;
  if (cc.length === 0) return `team-${dd.join("-")}`;
  return `${cc.join("-")}-${dd.join("-")}`;
}

export function resolutionToTestRules(resolution: ResolutionView, allRules: readonly Rule[]): PreviewRuleInput[] {
  const byId = new Map(allRules.map((r) => [r.id, r]));
  const out: PreviewRuleInput[] = [];
  for (const r of resolution.rules) {
    if (out.length >= 200) break;
    if (r.kind === "pack" || r.kind === "builtin") {
      out.push({ name: r.key, kind: "builtin", pattern: r.key, label: r.label });
      continue;
    }
    const saved = byId.get(r.rule_id);
    if (saved) {
      out.push({ name: saved.name, kind: saved.kind, pattern: saved.pattern, label: saved.label });
    }
  }
  return out;
}
