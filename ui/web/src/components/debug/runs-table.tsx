import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { DebugRun } from "@/lib/api-debug";
import { localTime, relativeTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { useNow } from "@/lib/use-now";
import { formatBytes, matchViews, payloadBytes, ruleLabels } from "./run-view";

const MAX_RULE_BADGES = 3;

interface RunsTableProps {
  runs: DebugRun[];
  selectedId: number | null;
  onOpen: (id: number) => void;
  loaded: boolean;
  error: string | null;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
}

// The runs, newest first. A row opens the run's dialog; "Load more" fetches the next older page.
export function RunsTable({
  runs,
  selectedId,
  onOpen,
  loaded,
  error,
  hasMore,
  loadingMore,
  onLoadMore,
}: RunsTableProps) {
  const now = useNow(15_000);

  return (
    <div className="flex flex-col gap-3">
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {!loaded && <p className="text-sm text-muted-foreground">Loading…</p>}
      {runs.length > 0 && (
        <div className="overflow-x-auto rounded-md border border-border">
          <Table aria-label="Debug runs">
            <TableHeader>
              <TableRow>
                <TableHead>Time</TableHead>
                <TableHead>Client</TableHead>
                <TableHead>Model</TableHead>
                <TableHead>Matches</TableHead>
                <TableHead>Rules</TableHead>
                <TableHead className="text-right">Size</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.map((run) => {
                const matches = matchViews(run.matches);
                const labels = ruleLabels(matches);
                const selected = run.id === selectedId;
                return (
                  <TableRow
                    key={run.id}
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
                    className={cn("cursor-pointer", selected ? "bg-accent" : "hover:bg-accent/50")}
                  >
                    <TableCell>
                      <time dateTime={run.ts} title={localTime(run.ts)} className="whitespace-nowrap">
                        {relativeTime(run.ts, now)}
                      </time>
                    </TableCell>
                    <TableCell className="max-w-[10rem] truncate">{run.client ?? "unknown client"}</TableCell>
                    <TableCell className="max-w-[12rem] truncate">{run.model ?? "no model"}</TableCell>
                    <TableCell>
                      {matches.length > 0 ? (
                        <Badge>
                          {matches.length} {matches.length === 1 ? "match" : "matches"}
                        </Badge>
                      ) : (
                        <span className="text-muted-foreground">none</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <span className="flex flex-wrap gap-1">
                        {labels.slice(0, MAX_RULE_BADGES).map((label) => (
                          <Badge key={label} variant="violet">
                            {label}
                          </Badge>
                        ))}
                        {labels.length > MAX_RULE_BADGES && (
                          <span className="text-xs text-muted-foreground">+{labels.length - MAX_RULE_BADGES}</span>
                        )}
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right text-muted-foreground">
                      {formatBytes(payloadBytes(run.original))}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      {hasMore && (
        <div>
          <Button variant="outline" size="sm" onClick={onLoadMore} disabled={loadingMore}>
            {loadingMore ? "Loading…" : "Load more"}
          </Button>
        </div>
      )}
    </div>
  );
}
