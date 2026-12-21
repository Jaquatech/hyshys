import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import type { DebugRun } from "@/lib/api-debug";
import { localTime, relativeTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { useNow } from "@/lib/use-now";
import { matchViews } from "./run-view";

interface RunsListProps {
  runs: DebugRun[];
  selectedId: number | null;
  onOpen: (id: number) => void;
  loaded: boolean;
  error: string | null;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
}

// The recent dry runs, newest first, beside the selected run. A row selects it (Enter or Space on a focused row too).
export function RunsList({ runs, selectedId, onOpen, loaded, error, hasMore, loadingMore, onLoadMore }: RunsListProps) {
  const now = useNow(15_000);

  return (
    <Panel title="Recent dry runs" subtitle="Newest first" className="lg:sticky lg:top-20" aria-label="Dry runs">
      <div className="flex flex-col gap-3">
        {error && (
          <p role="alert" className="text-sm text-raw">
            {error}
          </p>
        )}
        {!loaded && <p className="text-sm text-text-3">Loading…</p>}
        {runs.length > 0 && (
          <ul role="listbox" aria-label="Debug runs" className="flex max-h-[60dvh] flex-col gap-0.5 overflow-y-auto">
            {runs.map((run) => {
              const selected = run.id === selectedId;
              const count = matchViews(run.matches).length;
              return (
                <li
                  key={run.id}
                  role="option"
                  tabIndex={0}
                  aria-selected={selected}
                  data-state={selected ? "selected" : undefined}
                  onClick={() => onOpen(run.id)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onOpen(run.id);
                    }
                  }}
                  className={cn(
                    "grid cursor-pointer grid-cols-[1fr_auto_auto] items-center gap-3 rounded-[10px] px-2.5 py-2 text-[13.5px]",
                    selected ? "bg-hush/12 shadow-[inset_0_0_0_1px_var(--line-2)]" : "hover:bg-glass",
                  )}
                >
                  <span className="min-w-0 truncate font-medium">
                    #{run.id} {run.client || "unknown client"}
                    <span className="block truncate text-[12.5px] font-normal text-text-3">{run.model || "no model"}</span>
                  </span>
                  <span className="tabular-nums" title={`${count} ${count === 1 ? "value" : "values"} hushed`}>
                    {count}
                  </span>
                  <time dateTime={run.ts} title={localTime(run.ts)} className="whitespace-nowrap text-text-3 tabular-nums">
                    {relativeTime(run.ts, now)}
                  </time>
                </li>
              );
            })}
          </ul>
        )}
        {hasMore && (
          <div>
            <Button variant="outline" size="sm" onClick={onLoadMore} disabled={loadingMore}>
              {loadingMore ? "Loading…" : "Load more"}
            </Button>
          </div>
        )}
      </div>
    </Panel>
  );
}
