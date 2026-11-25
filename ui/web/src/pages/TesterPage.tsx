import { useMemo, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { HighlightedText } from "@/components/highlight/HighlightedText";
import { CleanedOutput } from "@/components/tester/CleanedOutput";
import { MatchesTable } from "@/components/tester/MatchesTable";
import { RulesPanel } from "@/components/tester/RulesPanel";
import { TextPanel } from "@/components/tester/TextPanel";
import { useTesterRun } from "@/components/tester/use-tester-run";
import { useTesterRules } from "@/components/tester/use-tester-rules";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { buildRunRules, enginePriority, formatNanos, type TesterRequest } from "@/lib/api-tester";
import { byteLength, MAX_TEXT_BYTES, SAMPLE_TEXT, type DraftRule } from "@/lib/tester";
import { cn } from "@/lib/utils";

// Regex101-style tester. Nothing typed here is saved: the request only asks the engine to run rules on the text.
export function TesterPage() {
  const { rules, builtins, selected, setSelected } = useTesterRules();
  const [text, setText] = useState(SAMPLE_TEXT);
  const [autoRun, setAutoRun] = useState(true);
  const [drafts, setDrafts] = useState<DraftRule[]>([]);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const builtinItems = builtins.status === "ready" ? builtins.items : [];
  const ordered = useMemo(
    () => (rules.status === "ready" ? enginePriority(rules.items, builtinItems) : []),
    [rules, builtinItems],
  );
  const chosen = useMemo(() => ordered.filter((r) => selected?.has(r.id) ?? false), [ordered, selected]);
  const runRules = buildRunRules(drafts, chosen);

  const bytes = byteLength(text);
  const tooLong = bytes > MAX_TEXT_BYTES;
  const ready = rules.status === "ready" && builtins.status !== "loading" && selected !== null;
  const request: TesterRequest | null =
    !ready || text.trim() === "" || tooLong || runRules.length === 0 ? null : { text, rules: runRules };
  const canRun = request !== null;

  const { result, run } = useTesterRun(request, autoRun);
  const data = result.data;
  const shownText = result.text ?? "";
  const topMessages = result.error !== null ? [result.error] : [];
  const selectionEmpty = ready && runRules.length === 0 && text.trim() !== "" && !tooLong;

  const toggleOne = (id: number) => {
    if (selected === null) return;
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };
  const toggleAll = () => {
    if (selected === null) return;
    const every = ordered.length > 0 && ordered.every((r) => selected.has(r.id));
    setSelected(every ? new Set<number>() : new Set(ordered.map((r) => r.id)));
  };

  // From lg up the page fills the height the app shell gives it: the three columns take the rest and each panel
  // scrolls inside itself. The cleaned output keeps a fixed height. Below lg everything stacks and the page scrolls.
  return (
    <div data-testid="tester-root" className="flex min-h-0 flex-1 flex-col gap-4 lg:h-full">
      <PageHeader
        title="Playground"
        purpose="Type or paste text and see exactly what the provider would receive. Nothing typed here is saved or sent anywhere."
      />

      <div
        data-testid="tester-columns"
        className="grid gap-4 lg:min-h-[420px] lg:flex-1 lg:grid-rows-[minmax(0,1fr)] lg:grid-cols-[260px_minmax(0,1.4fr)_minmax(0,1fr)]"
      >
        <Card className="order-3 flex min-h-0 flex-col lg:order-none">
          <RulesPanel
            rules={ordered}
            loading={rules.status === "loading"}
            loadError={rules.status === "error" ? rules.message : null}
            selected={selected}
            builtins={builtinItems}
            builtinError={builtins.status === "error" ? builtins.message : null}
            onToggle={toggleOne}
            onToggleAll={toggleAll}
            drafts={drafts}
            onDraftsChange={setDrafts}
          />
        </Card>

        <Card className="order-1 flex min-h-0 flex-col lg:order-none">
          <TextPanel
            text={text}
            bytes={bytes}
            onTextChange={setText}
            autoRun={autoRun}
            onAutoRunChange={setAutoRun}
            canRun={canRun}
            onRun={run}
            onLoadSample={() => setText(SAMPLE_TEXT)}
          />
        </Card>

        <div className="order-2 flex min-h-0 flex-col gap-4 lg:order-none">
          <Card className="flex min-h-40 flex-1 flex-col lg:min-h-0">
            <CardHeader>
              <CardTitle>Highlighted</CardTitle>
            </CardHeader>
            <CardContent className="min-h-0 flex-1 overflow-auto">
              {data === null ? (
                <p className="text-sm text-muted-foreground">Run the rules to see the matches in the text.</p>
              ) : (
                <HighlightedText
                  text={shownText}
                  matches={data.matches}
                  activeIndex={activeIndex}
                  onHover={setActiveIndex}
                />
              )}
            </CardContent>
          </Card>

          <Card className="flex min-h-40 flex-1 flex-col lg:min-h-0">
            <CardHeader>
              <CardTitle>Matches</CardTitle>
            </CardHeader>
            {/* @container: the Candidates column hides itself when this panel is narrow (see MatchesTable). */}
            <CardContent className="@container flex min-h-0 flex-1 flex-col">
              {data === null ? (
                <p className="text-sm text-muted-foreground">No run yet.</p>
              ) : (
                <MatchesTable
                  text={shownText}
                  rules={data.rules}
                  matches={data.matches}
                  errors={data.errors}
                  activeIndex={activeIndex}
                  onHover={setActiveIndex}
                />
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {(topMessages.length > 0 || selectionEmpty) && (
        <div
          role="alert"
          className={cn(
            "rounded-md border p-3 text-sm",
            topMessages.length > 0
              ? "border-destructive/50 bg-destructive/10 text-destructive"
              : "border-border text-muted-foreground",
          )}
        >
          {topMessages.length > 0 ? topMessages.join(" ") : "Select at least one rule to run."}
        </div>
      )}

      <Card className="shrink-0">
        <CardHeader className="flex-row items-center justify-between gap-3">
          <CardTitle>Cleaned output</CardTitle>
          <div className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
            {result.loading && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
            {result.loading && <span>Running…</span>}
            {!result.loading && data !== null && (
              <>
                <span>Engine time</span>
                <span className="font-mono tabular-nums text-foreground">{formatNanos(data.total_nanos)}</span>
              </>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {data === null ? (
            <p className="text-sm text-muted-foreground">The anonymised text appears here after a run.</p>
          ) : (
            <CleanedOutput cleaned={data.cleaned} matches={data.matches} />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
