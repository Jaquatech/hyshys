import { api } from "@/lib/api";
import type { RuleKind, TestResponse } from "@/lib/types";

export interface PreviewRuleInput {
  name: string;
  kind: RuleKind;
  pattern: string;
  label: string;
}

export type Sensitivity = "strict" | "balanced" | "quiet";
export type LabelMode = "" | "category" | "specific";
export type RuleSetMode = "enforce" | "shadow";

export interface PackSummary {
  pack: string;
  version: string;
  kind: string;
  title: string;
  reviewed: boolean;
  countries: string[];
  languages: string[];
  installed_at: string;
  rule_count: number;
  by_category: Record<string, number>;
  by_country: Record<string, number>;
}

export interface PackRuleDetail {
  id: number;
  spec_id: string | null;
  display_name: string | null;
  title: string | null;
  country: string | null;
  category: string | null;
  confidence: string | null;
  label: string;
  enabled: boolean;
  default_off: boolean;
}

export interface PackDetail extends PackSummary {
  sources: { url: string; accessed?: string }[];
  sample_texts: string[];
  rules: PackRuleDetail[];
}

export interface ProfileOverride {
  enabled?: boolean;
  action?: string;
}

export interface ProfileDoc {
  schema: 1;
  name: string;
  title?: string;
  extends?: string;
  countries?: string[];
  domains?: string[];
  sensitivity?: Sensitivity;
  label_mode?: LabelMode;
  mode?: RuleSetMode;
  include?: string[];
  overrides?: Record<string, ProfileOverride>;
  allowlist?: string[];
}

export interface ProfileNotice {
  code: string;
  pack?: string;
  rule?: string;
  message: string;
}

export interface ResolvedRuleView {
  rule_id: number;
  key: string;
  kind: string;
  pack?: string;
  country?: string;
  category?: string;
  confidence?: string;
  label: string;
  enabled: boolean;
}

export interface ResolutionView {
  name: string;
  countries: string[];
  domains: string[];
  sensitivity: Sensitivity;
  label_mode: LabelMode;
  allowlist: string[];
  packs: string[];
  rules: ResolvedRuleView[];
  by_category: Record<string, number>;
  notices: ProfileNotice[];
}

export interface SavedProfileView {
  id: number;
  name: string;
  profile: ProfileDoc;
  applied_rule_set_id: number | null;
  applied_rule_set_name: string | null;
  modified: boolean;
  created_at: string;
  updated_at: string;
  resolution?: ResolutionView;
}

export interface CoverageRuleItem {
  id: number;
  spec_id: string;
  display_name: string | null;
  confidence: string | null;
  active: boolean;
}

export type CoverageStatus = "covered" | "experimental" | "none";

export interface CoverageCell {
  country: string;
  category: string;
  total: number;
  active: number;
  reviewed: boolean;
  status: CoverageStatus;
  rules: CoverageRuleItem[];
}

export interface CoverageUniversalItem {
  key: string;
  name: string;
  active: boolean;
  source: string;
}

export interface CoverageUniversalGroup {
  id: string;
  title: string;
  items: CoverageUniversalItem[];
}

export interface CoverageInherited {
  label: string;
  rules: string[];
}

export interface CoverageResponse {
  countries: string[];
  pack_countries?: string[];
  categories: string[];
  cells: CoverageCell[];
  universal?: CoverageUniversalGroup[];
  inherited_by_category?: Record<string, CoverageInherited>;
}

export const listPacks = () => api<PackSummary[]>("GET", "/packs");
export const getPackDetail = (pack: string) => api<PackDetail>("GET", `/packs/${encodeURIComponent(pack)}`);
export const listProfiles = () => api<SavedProfileView[]>("GET", "/profiles");
export const resolveProfile = (doc: ProfileDoc) => api<ResolutionView>("POST", "/profiles/resolve", doc);
export const createProfile = (body: ProfileDoc & { clients?: string[]; force?: boolean }) =>
  api<SavedProfileView>("POST", "/profiles", body);

export function getCoverage(params?: { profile?: string; rule_set_id?: number }) {
  const qs = new URLSearchParams();
  if (params?.profile) qs.set("profile", params.profile);
  if (params?.rule_set_id !== undefined) qs.set("rule_set_id", String(params.rule_set_id));
  const suffix = qs.toString();
  return api<CoverageResponse>("GET", suffix ? `/coverage?${suffix}` : "/coverage");
}

export const testProfilePreview = (
  body: {
    text: string;
    rules: PreviewRuleInput[];
    sensitivity: Sensitivity;
    label_mode: LabelMode;
  },
  signal?: AbortSignal,
) => api<TestResponse>("POST", "/test", body, signal);
