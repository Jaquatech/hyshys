import { useMemo, useState } from "react";
import { useCanWrite } from "@/components/auth/auth-context";
import { DraftsAndTiming } from "@/components/tester/DraftsAndTiming";
import { ExplainPanel } from "@/components/tester/ExplainPanel";
import { InputPane } from "@/components/tester/InputPane";
import { MatchesTable } from "@/components/tester/MatchesTable";
import { OutputPane } from "@/components/tester/OutputPane";
import { buildNameResolver } from "@/components/tester/rule-names";
import { SamplePickerDialog } from "@/components/tester/SamplePickerDialog";
import { usePlaygroundSets } from "@/components/tester/use-playground-sets";
import { useTesterRun } from "@/components/tester/use-tester-run";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { buildRequest, type TesterRequest } from "@/lib/api-tester";
import { byteLength, MAX_TEXT_BYTES, SAMPLE_TEXT, type DraftRule } from "@/lib/tester";

// "Try a prompt": paste text and see what the provider would receive for a chosen rule set. Nothing typed here is
// saved: the request only asks the engine to run the rules on the text.
export function TesterPage() {
  const canWrite = useCanWrite();
  if (!canWrite) {
    return (
      <div data-testid="playground-root" className="flex flex-col gap-4">
        <PageHeader title="Playground" purpose="Try a prompt against your rules." />
        <p role="status" className="text-sm text-text-2">
          The Playground is for admins.
        </p>
      </div>
    );
  }
  return <PlaygroundBody />;
}

function PlaygroundBody() {
  const sets = usePlaygroundSets();
  const [text, setText] = useState(SAMPLE_TEXT);
  const [drafts, setDrafts] = useState<DraftRule[]>([]);
  const [samplesOpen, setSamplesOpen] = useState(false);

  const bytes = byteLength(text);
  const tooLong = bytes > MAX_TEXT_BYTES;
  const request: TesterRequest | null = useMemo(
    () => (!sets.ready || text.trim() === "" || tooLong ? null : buildRequest(text, sets.chosenId, drafts)),
    [sets.ready, sets.chosenId, text, tooLong, drafts],
  );

  const { result } = useTesterRun(request, true);
  const data = result.data;
  const matchedText = result.text;
  // The drafts of the run on screen run first and may reuse an engine name: those names stay as sent.
  const resolveName = useMemo(
    () => buildNameResolver(sets.rules, drafts.map((d) => d.name)),
    [sets.rules, drafts],
  );

  return (
    <div data-testid="playground-root" className="flex min-h-0 flex-1 flex-col gap-4 lg:overflow-y-auto">
      <PageHeader
        title="Playground"
        purpose="Type or paste text and see exactly what the provider would receive. Nothing typed here is saved or sent anywhere."
        actions={
          <>
            <select
              aria-label="Rule set"
              className="h-9 rounded-lg border border-line bg-glass px-3 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={sets.value}
              disabled={!sets.ready}
              onChange={(e) => sets.setValue(e.target.value)}
            >
              {sets.options.map((o) => (
                <option key={o.value} value={o.value} className="bg-ink-2">
                  {o.label}
                </option>
              ))}
            </select>
            <Button variant="outline" size="sm" onClick={() => setSamplesOpen(true)}>
              Samples…
            </Button>
          </>
        }
      />

      {result.error !== null && (
        <div role="alert" className="rounded-lg border border-raw/40 bg-raw/10 p-3 text-sm text-raw">
          {result.error}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <InputPane
          text={text}
          bytes={bytes}
          onTextChange={setText}
          matches={data?.matches ?? []}
          matchedText={matchedText}
        />
        <OutputPane data={data} loading={result.loading} />
      </div>

      {data !== null && matchedText !== null && (
        <MatchesTable text={matchedText} matches={data.matches} errors={data.errors} resolveName={resolveName} />
      )}

      {data !== null && matchedText !== null && (
        <ExplainPanel
          text={matchedText}
          matches={data.matches}
          needsContext={data.needs_context ?? []}
          rules={sets.rules ?? []}
          resolveName={resolveName}
        />
      )}

      <DraftsAndTiming drafts={drafts} onDraftsChange={setDrafts} data={data} resolveName={resolveName} />

      <SamplePickerDialog
        open={samplesOpen}
        currentText={text}
        onClose={() => setSamplesOpen(false)}
        onSelect={setText}
      />
    </div>
  );
}
