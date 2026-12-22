import { useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { CoverageMatrix } from "@/components/profiles/CoverageMatrix";
import {
  buildCountryOptions,
  categoryLabel,
  DATA_DOMAINS,
  resolutionToTestRules,
  SENSITIVITY_ROWS,
  suggestProfileName,
} from "@/components/profiles/profile-model";
import { Highlighted } from "@/components/rules/RuleBuilder";
import { nameError } from "@/components/rule-sets/rule-set-model";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { listRules } from "@/lib/api";
import {
  createProfile,
  getCoverage,
  getPackDetail,
  listPacks,
  resolveProfile,
  testProfilePreview,
  type CoverageResponse,
  type LabelMode,
  type PackSummary,
  type ResolutionView,
  type RuleSetMode,
  type Sensitivity,
} from "@/lib/api-profiles";
import { listKnownClients, type KnownClient } from "@/lib/api-rule-sets";
import { byteToCharOffsets } from "@/lib/offsets";
import type { Rule, TestResponse } from "@/lib/types";
import { cn, errorMessage } from "@/lib/utils";

type Step = 1 | 2 | 3 | 4;

const STEP_TITLES: Record<Step, string> = {
  1: "Countries",
  2: "Data",
  3: "Sensitivity",
  4: "Review",
};

interface ProfileWizardDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (name: string, mode: RuleSetMode) => void;
}

export function ProfileWizardDialog({ open, onOpenChange, onCreated }: ProfileWizardDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        {open && <WizardBody onCreated={onCreated} onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function WizardBody({ onCreated, onClose }: { onCreated: (name: string, mode: RuleSetMode) => void; onClose: () => void }) {
  const [step, setStep] = useState<Step>(1);
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  // Reference data
  const [packs, setPacks] = useState<PackSummary[]>([]);
  const [allRules, setAllRules] = useState<Rule[]>([]);
  const [knownClients, setKnownClients] = useState<KnownClient[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Wizard selections
  const [countryQuery, setCountryQuery] = useState("");
  const [countries, setCountries] = useState<string[]>([]);
  const [domains, setDomains] = useState<string[]>([]);
  const [sensitivity, setSensitivity] = useState<Sensitivity>("balanced");
  const [labelMode, setLabelMode] = useState<LabelMode>("category");

  // Step 4 state
  const [nameInput, setNameInput] = useState<string | null>(null);
  const [selectedClients, setSelectedClients] = useState<string[]>([]);
  const [mode, setMode] = useState<RuleSetMode>("shadow");
  const [resolution, setResolution] = useState<ResolutionView | null>(null);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [coverage, setCoverage] = useState<CoverageResponse | null>(null);
  const [samples, setSamples] = useState<string[]>([]);
  const [sampleIdx, setSampleIdx] = useState(0);
  const [sampleText, setSampleText] = useState("");
  const [preview, setPreview] = useState<TestResponse | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([listPacks(), listRules(), listKnownClients()])
      .then(([p, r, c]) => {
        if (!active) return;
        setPacks(p);
        setAllRules(r);
        setKnownClients(c);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (active) setLoadError(errorMessage(err));
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    headingRef.current?.focus();
  }, [step]);

  const countryOptions = useMemo(() => buildCountryOptions(packs), [packs]);
  const filteredCountries = useMemo(() => {
    const q = countryQuery.trim().toLowerCase();
    if (!q) return countryOptions;
    return countryOptions.filter((c) => c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q));
  }, [countryOptions, countryQuery]);

  const groupedCountries = useMemo(
    () =>
      (["EU", "EEA", "Other"] as const)
        .map((region) => ({ region, items: filteredCountries.filter((c) => c.region === region) }))
        .filter((g) => g.items.length > 0),
    [filteredCountries],
  );

  const profileName = nameInput ?? suggestProfileName(countries, domains);
  const nameErr = profileName.trim() === "" ? "Enter a name for the rule set." : nameError(profileName.trim());

  const toggleCountry = (code: string) => {
    setCountries((prev) => (prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]));
  };

  const toggleDomain = (id: string) => {
    setDomains((prev) => (prev.includes(id) ? prev.filter((d) => d !== id) : [...prev, id]));
  };

  const toggleClient = (name: string) => {
    setSelectedClients((prev) => (prev.includes(name) ? prev.filter((c) => c !== name) : [...prev, name]));
  };

  // Resolve profile, load coverage, and fetch localized sample texts when entering Step 4.
  useEffect(() => {
    if (step !== 4) return;
    let active = true;
    setResolution(null);
    setResolveError(null);
    setPreview(null);
    setPreviewError(null);

    const doc = {
      schema: 1 as const,
      name: (nameInput ?? suggestProfileName(countries, domains)).trim() || "company-profile",
      countries,
      domains,
      include: ["eu-core"],
      sensitivity,
      label_mode: labelMode,
    };

    const firstWithPack = countryOptions.find((c) => countries.includes(c.code) && c.countryPackId !== null);
    const samplePackId = firstWithPack?.countryPackId ?? (packs.some((p) => p.pack === "eu-core") ? "eu-core" : null);

    Promise.all([
      resolveProfile(doc),
      getCoverage().catch(() => null),
      samplePackId ? getPackDetail(samplePackId).catch(() => null) : Promise.resolve(null),
    ])
      .then(([res, cov, detail]) => {
        if (!active) return;
        setResolution(res);
        setCoverage(cov);
        const texts = detail?.sample_texts ?? [];
        setSamples(texts);
        setSampleIdx(0);
        if (texts.length > 0) setSampleText(texts[0]);
      })
      .catch((err: unknown) => {
        if (active) setResolveError(errorMessage(err));
      });

    return () => {
      active = false;
    };
  }, [step, countries, domains, sensitivity, labelMode, countryOptions, packs, nameInput]);

  // Run Playground-style preview on sample text in Step 4.
  useEffect(() => {
    if (step !== 4 || !resolution || sampleText.trim() === "") {
      setPreview(null);
      return;
    }
    const ctrl = new AbortController();
    setPreviewError(null);
    const timer = window.setTimeout(() => {
      testProfilePreview(
        {
          text: sampleText,
          rules: resolutionToTestRules(resolution, allRules),
          sensitivity,
          label_mode: labelMode,
        },
        ctrl.signal,
      )
        .then((res) => {
          if (!ctrl.signal.aborted) setPreview(res);
        })
        .catch((err: unknown) => {
          if (!ctrl.signal.aborted) setPreviewError(errorMessage(err));
        });
    }, 250);
    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [step, resolution, sampleText, allRules, sensitivity, labelMode]);

  const activeSpecIds = useMemo(() => {
    if (!resolution) return new Set<string>();
    return new Set(resolution.rules.filter((r) => r.kind === "pack").map((r) => r.key));
  }, [resolution]);

  const skippedSpans = useMemo(() => {
    if (!preview?.needs_context?.length) return [];
    const mapped = byteToCharOffsets(sampleText, preview.needs_context);
    return preview.needs_context.map((item, i) => ({
      ...item,
      snippet: sampleText.slice(mapped[i].start, mapped[i].end),
    }));
  }, [preview, sampleText]);

  const submit = async () => {
    const trimmed = profileName.trim();
    if (nameErr !== null || !resolution) return;
    setSaving(true);
    setSaveError(null);
    try {
      await createProfile({
        schema: 1,
        name: trimmed,
        countries,
        domains,
        include: ["eu-core"],
        sensitivity,
        label_mode: labelMode,
        mode,
        clients: selectedClients,
      });
      onCreated(trimmed, mode);
      onClose();
    } catch (err: unknown) {
      setSaveError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>New from profile</DialogTitle>
        <DialogDescription asChild>
          <h3 ref={headingRef} tabIndex={-1} className="text-sm text-muted-foreground focus:outline-none">
            {`Step ${step} of 4: ${STEP_TITLES[step]}`}
          </h3>
        </DialogDescription>
      </DialogHeader>

      {loadError && (
        <p role="alert" className="text-sm text-destructive">
          Could not load installed packs: {loadError}
        </p>
      )}

      {step === 1 && (
        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="pw-country-search">Where do you operate?</Label>
            <Input
              id="pw-country-search"
              type="search"
              aria-label="Search countries"
              placeholder="Search countries by name or code (e.g. Spain, ES)"
              value={countryQuery}
              onChange={(e) => setCountryQuery(e.target.value)}
            />
          </div>

          {countries.length > 0 && (
            <div className="flex flex-wrap gap-1.5" aria-label="Selected countries">
              {countries.map((code) => {
                const info = countryOptions.find((c) => c.code === code);
                return (
                  <span
                    key={code}
                    className="inline-flex items-center gap-1 rounded-full border border-hush/40 bg-hush/15 px-2.5 py-0.5 text-xs text-foreground"
                  >
                    {info?.name ?? code} ({code})
                    <button
                      type="button"
                      aria-label={`Remove ${info?.name ?? code}`}
                      onClick={() => toggleCountry(code)}
                      className="rounded-full p-0.5 hover:bg-glass-2"
                    >
                      <X className="size-3" />
                    </button>
                  </span>
                );
              })}
            </div>
          )}

          <div className="grid max-h-[42vh] gap-4 overflow-y-auto pr-1">
            {groupedCountries.map(({ region, items }) => (
              <section key={region} aria-label={region} className="grid gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-text-3">{region}</h4>
                <div className="grid gap-2 sm:grid-cols-2">
                  {items.map((c) => {
                    const checked = countries.includes(c.code);
                    return (
                      <label
                        key={c.code}
                        className={cn(
                          "flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm transition-colors",
                          checked ? "border-hush/60 bg-hush/10" : "border-line bg-glass hover:bg-glass-2",
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleCountry(c.code)}
                            className="size-4 accent-hush"
                          />
                          <span className="truncate font-medium">{c.name}</span>
                          <span className="font-mono text-xs text-text-3">{c.code}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5 text-xs text-text-2">
                          {c.hasCountryPack && <Badge variant="outline">pack</Badge>}
                          <span className="tabular-nums">{c.ruleCount === 1 ? "1 rule" : `${c.ruleCount} rules`}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </section>
            ))}
            {groupedCountries.length === 0 && (
              <p className="text-sm text-text-2">No countries match this search.</p>
            )}
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="grid gap-3">
          <p className="text-sm text-text-2">What kind of data does this office or team handle?</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {DATA_DOMAINS.map((d) => {
              const checked = domains.includes(d.id);
              return (
                <label
                  key={d.id}
                  className={cn(
                    "flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm transition-colors",
                    checked ? "border-hush/60 bg-hush/10" : "border-line bg-glass hover:bg-glass-2",
                  )}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleDomain(d.id)}
                    className="mt-0.5 size-4 accent-hush"
                  />
                  <span className="grid gap-0.5">
                    <span className="font-medium">{d.label}</span>
                    <span className="text-xs text-text-2">{d.purpose}</span>
                  </span>
                </label>
              );
            })}
          </div>
          {domains.includes("health") && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning"
            >
              <span>Health includes special-category data: strict profile is recommended.</span>
              {sensitivity !== "strict" && (
                <Button size="sm" variant="outline" onClick={() => setSensitivity("strict")}>
                  Use strict
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      {step === 3 && (
        <div className="grid gap-4">
          <div className="overflow-x-auto rounded-lg border border-line bg-glass">
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">Sensitivity modes and how they treat detector confidence</caption>
              <thead>
                <tr className="border-b border-line text-left text-xs text-text-2">
                  <th scope="col" className="px-3 py-2 font-medium">Mode</th>
                  <th scope="col" className="px-3 py-2 font-medium">High certainty</th>
                  <th scope="col" className="px-3 py-2 font-medium">Medium certainty</th>
                  <th scope="col" className="px-3 py-2 font-medium">Format only</th>
                  <th scope="col" className="px-3 py-2 font-medium">Intended for</th>
                </tr>
              </thead>
              <tbody>
                {SENSITIVITY_ROWS.map((row) => {
                  const active = sensitivity === row.id;
                  return (
                    <tr
                      key={row.id}
                      className={cn("border-b border-line last:border-0", active && "bg-hush/10")}
                    >
                      <td className="px-3 py-2.5">
                        <label className="flex cursor-pointer items-center gap-2 font-medium">
                          <input
                            type="radio"
                            name="pw-sensitivity"
                            value={row.id}
                            checked={active}
                            onChange={() => setSensitivity(row.id)}
                            className="accent-hush"
                          />
                          {row.label}
                        </label>
                      </td>
                      <td className="px-3 py-2.5 text-text-2">{row.high}</td>
                      <td className="px-3 py-2.5 text-text-2">{row.medium}</td>
                      <td className="px-3 py-2.5 text-text-2">{row.low}</td>
                      <td className="px-3 py-2.5 text-text-2">{row.intendedFor}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <fieldset className="grid gap-2">
            <legend className="text-sm font-medium">Placeholder labels</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              <label
                className={cn(
                  "flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm",
                  labelMode === "category" ? "border-hush/60 bg-hush/10" : "border-line bg-glass",
                )}
              >
                <input
                  type="radio"
                  name="pw-label-mode"
                  value="category"
                  checked={labelMode === "category"}
                  onChange={() => setLabelMode("category")}
                  className="mt-0.5 accent-hush"
                />
                <span className="grid gap-0.5">
                  <span className="font-medium">Category</span>
                  <span className="text-xs text-text-2">Shared labels such as {"<NATIONAL_ID_1>"} or {"<VAT_1>"}.</span>
                </span>
              </label>
              <label
                className={cn(
                  "flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm",
                  labelMode === "specific" ? "border-hush/60 bg-hush/10" : "border-line bg-glass",
                )}
              >
                <input
                  type="radio"
                  name="pw-label-mode"
                  value="specific"
                  checked={labelMode === "specific"}
                  onChange={() => setLabelMode("specific")}
                  className="mt-0.5 accent-hush"
                />
                <span className="grid gap-0.5">
                  <span className="font-medium">Specific</span>
                  <span className="text-xs text-text-2">Detector-specific labels such as {"<DNI_1>"} or {"<HETU_1>"}.</span>
                </span>
              </label>
            </div>
          </fieldset>
        </div>
      )}

      {step === 4 && (
        <div className="grid gap-4">
          {resolveError && (
            <p role="alert" className="text-sm text-destructive">
              Could not resolve profile: {resolveError}
            </p>
          )}
          {!resolution && !resolveError && <p className="text-sm text-text-2">Resolving rules…</p>}

          {resolution && (
            <>
              {resolution.notices.length > 0 && (
                <ul aria-label="Profile notices" className="grid gap-1.5 rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs text-warning">
                  {resolution.notices.map((n, i) => (
                    <li key={`${n.code}-${i}`}>{n.message}</li>
                  ))}
                </ul>
              )}

              <Tabs defaultValue="rules">
                <TabsList>
                  <TabsTrigger value="rules">Resolved rules ({resolution.rules.length})</TabsTrigger>
                  <TabsTrigger value="coverage">Coverage</TabsTrigger>
                </TabsList>
                <TabsContent value="rules" className="grid gap-3">
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(resolution.by_category)
                      .sort(([a], [b]) => a.localeCompare(b))
                      .map(([cat, count]) => (
                        <Badge key={cat} variant="outline">
                          {categoryLabel(cat)}: {count}
                        </Badge>
                      ))}
                  </div>
                  <div className="max-h-40 overflow-y-auto rounded-lg border border-line bg-glass p-2">
                    <ul className="grid gap-1 text-xs sm:grid-cols-2">
                      {resolution.rules.map((r) => (
                        <li key={`${r.kind}-${r.rule_id}-${r.key}`} className="flex items-center justify-between gap-2 px-2 py-1">
                          <span className="truncate font-mono">{r.key}</span>
                          <span className="shrink-0 text-text-3">{r.label}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </TabsContent>
                <TabsContent value="coverage">
                  {coverage ? (
                    <CoverageMatrix
                      data={coverage}
                      activeSpecIds={activeSpecIds}
                      focusCountries={countries}
                    />
                  ) : (
                    <p className="text-sm text-text-2">Coverage matrix is unavailable.</p>
                  )}
                </TabsContent>
              </Tabs>

              <section aria-label="Preview" className="grid gap-2 rounded-lg border border-line bg-glass p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label htmlFor="pw-sample">Preview on sample text</Label>
                  {samples.length > 1 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        const next = (sampleIdx + 1) % samples.length;
                        setSampleIdx(next);
                        setSampleText(samples[next]);
                      }}
                    >
                      Next sample
                    </Button>
                  )}
                </div>
                <Textarea
                  id="pw-sample"
                  rows={3}
                  value={sampleText}
                  placeholder="Paste a sample text to test these rules"
                  onChange={(e) => setSampleText(e.target.value)}
                />
                {previewError && (
                  <p role="alert" className="text-xs text-destructive">
                    {previewError}
                  </p>
                )}
                {preview && (
                  <div className="grid gap-2">
                    <Highlighted text={sampleText} matches={preview.matches} />
                    <pre className="whitespace-pre-wrap break-words rounded-md border border-border bg-background p-2.5 font-mono text-xs">
                      {preview.cleaned}
                    </pre>
                    {skippedSpans.length > 0 && (
                      <div className="grid gap-1 text-xs text-warning">
                        <p className="font-medium">Skipped: needs a keyword nearby</p>
                        <ul className="grid gap-1">
                          {skippedSpans.map((s, i) => (
                            <li key={`${s.rule_name}-${s.start}-${i}`} className="font-mono">
                              {s.snippet} ({s.rule_name})
                              {s.keywords.length > 0 ? ` — try: ${s.keywords.slice(0, 4).join(", ")}` : ""}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </section>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="pw-name">Rule set name</Label>
                  <Input
                    id="pw-name"
                    value={profileName}
                    onChange={(e) => setNameInput(e.target.value)}
                  />
                  {nameErr && <p className="text-xs text-destructive">{nameErr}</p>}
                </div>

                <fieldset className="grid gap-1.5">
                  <legend className="text-sm font-medium">Mode</legend>
                  <div className="grid gap-1.5">
                    <label className="flex cursor-pointer items-center gap-2 text-sm">
                      <input
                        type="radio"
                        name="pw-mode"
                        value="shadow"
                        checked={mode === "shadow"}
                        onChange={() => setMode("shadow")}
                        className="accent-hush"
                      />
                      <span>Shadow: reports only</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-2 text-sm">
                      <input
                        type="radio"
                        name="pw-mode"
                        value="enforce"
                        checked={mode === "enforce"}
                        onChange={() => setMode("enforce")}
                        className="accent-hush"
                      />
                      <span>Enforce</span>
                    </label>
                  </div>
                </fieldset>
              </div>

              {knownClients.length > 0 && (
                <fieldset className="grid gap-1.5">
                  <legend className="text-sm font-medium">Assign clients (optional)</legend>
                  <div className="flex flex-wrap gap-2">
                    {knownClients.map((c) => {
                      const checked = selectedClients.includes(c.name);
                      return (
                        <label
                          key={c.name}
                          className={cn(
                            "flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs",
                            checked ? "border-hush/60 bg-hush/15 text-foreground" : "border-line bg-glass text-text-2",
                          )}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleClient(c.name)}
                            className="accent-hush"
                          />
                          <span className="font-mono">{c.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              )}
            </>
          )}

          {saveError && (
            <p role="alert" className="text-sm text-destructive">
              {saveError}
            </p>
          )}
        </div>
      )}

      <DialogFooter>
        <Button variant="ghost" onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        {step > 1 && (
          <Button variant="outline" onClick={() => setStep((s) => (s - 1) as Step)} disabled={saving}>
            Back
          </Button>
        )}
        {step < 4 ? (
          <Button onClick={() => setStep((s) => (s + 1) as Step)}>Next</Button>
        ) : (
          <Button onClick={() => void submit()} disabled={saving || !resolution || nameErr !== null}>
            {saving ? "Creating…" : "Create rule set"}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
