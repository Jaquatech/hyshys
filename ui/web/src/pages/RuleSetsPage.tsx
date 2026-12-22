import { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { useCanWrite } from "@/components/auth/auth-context";
import { CoverageMatrix } from "@/components/profiles/CoverageMatrix";
import { ProfileWizardDialog } from "@/components/profiles/ProfileWizardDialog";
import { RuleSetsInbox } from "@/components/rule-sets/RuleSetsInbox";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getCoverage, type CoverageResponse, type RuleSetMode } from "@/lib/api-profiles";
import { listRuleSets, type RuleSet } from "@/lib/api-rule-sets";
import { errorMessage } from "@/lib/utils";

export function RuleSetsPage() {
  const canWrite = useCanWrite();
  const [tab, setTab] = useState("rules");
  const [wizardOpen, setWizardOpen] = useState(false);
  const [refreshSeq, setRefreshSeq] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  // Coverage tab state
  const [sets, setSets] = useState<RuleSet[]>([]);
  const [selectedSetId, setSelectedSetId] = useState<string>("all");
  const [coverage, setCoverage] = useState<CoverageResponse | null>(null);
  const [coverageError, setCoverageError] = useState<string | null>(null);

  const loadCoverage = useCallback(async (setId: string) => {
    try {
      const numeric = setId === "all" ? undefined : Number(setId);
      const [cov, loadedSets] = await Promise.all([
        getCoverage(numeric !== undefined && Number.isFinite(numeric) ? { rule_set_id: numeric } : undefined),
        listRuleSets().catch(() => [] as RuleSet[]),
      ]);
      setCoverage(cov);
      if (loadedSets.length > 0) setSets(loadedSets);
      setCoverageError(null);
    } catch (err: unknown) {
      setCoverageError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    if (tab !== "coverage") return;
    void loadCoverage(selectedSetId);
  }, [tab, selectedSetId, loadCoverage, refreshSeq]);

  const handleCreated = (name: string, mode: RuleSetMode) => {
    setRefreshSeq((n) => n + 1);
    setNotice(
      mode === "shadow"
        ? `Created profile rule set "${name}" in shadow mode (reports only).`
        : `Created profile rule set "${name}" in enforce mode.`,
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Rule sets"
        purpose="A rule set chooses which rules protect a client. A client without a set uses default, which always has every rule."
        actions={
          canWrite ? (
            <Button size="sm" onClick={() => setWizardOpen(true)}>
              <Plus />
              New from profile
            </Button>
          ) : undefined
        }
      />

      {notice && (
        <p role="status" className="rounded-md border border-safe/40 bg-safe/10 px-3 py-2 text-sm text-safe">
          {notice}
        </p>
      )}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="rules">Rules</TabsTrigger>
          <TabsTrigger value="coverage">Coverage</TabsTrigger>
        </TabsList>
        <TabsContent value="rules">
          <RuleSetsInbox key={refreshSeq} />
        </TabsContent>
        <TabsContent value="coverage" className="grid gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor="coverage-set-select" className="text-sm font-medium text-text-2">
              Rule set
            </label>
            <select
              id="coverage-set-select"
              value={selectedSetId}
              onChange={(e) => setSelectedSetId(e.target.value)}
              className="h-9 rounded-md border border-line bg-ink-2 px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hush"
            >
              <option value="all">All installed packs</option>
              {sets
                .filter((s) => s.id !== null)
                .map((s) => (
                  <option key={s.id} value={String(s.id)}>
                    {s.name}
                    {s.mode === "shadow" ? " (Shadow)" : ""}
                  </option>
                ))}
            </select>
          </div>
          {coverageError && (
            <p role="alert" className="text-sm text-destructive">
              Could not load coverage: {coverageError}
            </p>
          )}
          {coverage ? (
            <CoverageMatrix data={coverage} />
          ) : (
            !coverageError && <p className="text-sm text-text-2">Loading coverage…</p>
          )}
        </TabsContent>
      </Tabs>

      <ProfileWizardDialog open={wizardOpen} onOpenChange={setWizardOpen} onCreated={handleCreated} />
    </div>
  );
}
