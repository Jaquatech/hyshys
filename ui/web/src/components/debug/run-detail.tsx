import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import type { DebugRun } from "@/lib/api-debug";
import { formatPayload } from "@/lib/payload";
import { localTime, relativeTime } from "@/lib/time";
import { CopyButton } from "./copy-button";
import { DiffView } from "./diff-view";
import { MatchesTable } from "./matches-table";
import { matchViews } from "./run-view";

interface RunDetailProps {
  run: DebugRun;
  // Whether a newer (Previous) or older (Next) run is loaded.
  hasPrevious: boolean;
  hasNext: boolean;
  onStep: (delta: -1 | 1) => void;
}

// One dry run: the title, Previous and Next, the copy buttons, the side-by-side diff and the matches.
export function RunDetail({ run, hasPrevious, hasNext, onStep }: RunDetailProps) {
  const matches = useMemo(() => matchViews(run.matches), [run.matches]);
  const original = useMemo(() => formatPayload(run.original), [run.original]);
  const cleaned = useMemo(() => formatPayload(run.cleaned), [run.cleaned]);
  const values = matches.flatMap((m) => (m.value === null ? [] : [m.value]));
  const placeholders = matches.flatMap((m) => (m.placeholder ? [m.placeholder] : []));
  const count = matches.length;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Panel
        aria-label="Dry run"
        title={`Dry run #${run.id} · ${run.client || "unknown client"} · ${run.model || "no model"}`}
        subtitle={
          <>
            <time dateTime={run.ts} title={localTime(run.ts)}>
              {relativeTime(run.ts)}
            </time>
            {" · "}
            {count} {count === 1 ? "value" : "values"} hushed
          </>
        }
        actions={
          <>
            <CopyButton text={original} label="Copy original" />
            <CopyButton text={cleaned} label="Copy cleaned" />
            <Button variant="ghost" size="sm" disabled={!hasPrevious} onClick={() => onStep(-1)}>
              Previous
            </Button>
            <Button variant="ghost" size="sm" disabled={!hasNext} onClick={() => onStep(1)}>
              Next
            </Button>
          </>
        }
      >
        <DiffView original={original} cleaned={cleaned} values={values} placeholders={placeholders} />
        <p className="mt-3 text-[12.5px] text-text-3">↑ ↓ previous or next run</p>
      </Panel>

      <Panel aria-label="Matches" title="Matches" subtitle="Each value the rules found, and the placeholder that replaced it.">
        <MatchesTable matches={matches} />
      </Panel>
    </div>
  );
}
