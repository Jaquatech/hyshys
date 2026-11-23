import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { parseMatches } from "@/lib/payload";
import type { DebugEvent } from "@/lib/types";
import { localTime, relativeTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { useNow } from "@/lib/use-now";

interface DebugListProps {
  events: DebugEvent[];
  selectedId: number | null;
  onSelect: (id: number) => void;
  loaded: boolean;
  error: string | null;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
}

// The left column: debug rows, newest first, with a "Load more" button for older pages.
export function DebugList({
  events,
  selectedId,
  onSelect,
  loaded,
  error,
  hasMore,
  loadingMore,
  onLoadMore,
}: DebugListProps) {
  const now = useNow(15_000);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Requests</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {!loaded && <p className="text-sm text-muted-foreground">Loading…</p>}
        {loaded && events.length === 0 && !error && (
          <p className="text-sm text-muted-foreground">No debug rows yet.</p>
        )}
        {events.length > 0 && (
          <ul aria-label="Debug events" className="flex max-h-[70vh] flex-col gap-1 overflow-auto">
            {events.map((event) => {
              const count = parseMatches(event.matches).length;
              const selected = event.id === selectedId;
              return (
                <li key={event.id}>
                  <button
                    type="button"
                    aria-pressed={selected}
                    onClick={() => onSelect(event.id)}
                    className={cn(
                      "flex w-full flex-col gap-1 rounded-md border px-3 py-2 text-left text-sm transition-colors",
                      selected ? "border-primary bg-accent" : "border-transparent hover:bg-accent/50",
                    )}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <time dateTime={event.ts} title={localTime(event.ts)} className="text-muted-foreground">
                        {relativeTime(event.ts, now)}
                      </time>
                      <Badge variant={count > 0 ? "default" : "outline"}>
                        {count} {count === 1 ? "match" : "matches"}
                      </Badge>
                    </span>
                    <span className="truncate">
                      {event.client ?? "unknown client"} · {event.model ?? "no model"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {hasMore && (
          <Button variant="outline" size="sm" onClick={onLoadMore} disabled={loadingMore}>
            {loadingMore ? "Loading…" : "Load more"}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
