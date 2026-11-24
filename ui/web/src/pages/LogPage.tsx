import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { LogFilterBar } from "@/components/log/log-filter-bar";
import { LogHistogram } from "@/components/log/log-histogram";
import { LogPanel } from "@/components/log/log-panel";
import { LogTable } from "@/components/log/log-table";
import { RangeSelect } from "@/components/log/range-select";
import { useLogFeed } from "@/components/log/use-log-feed";
import { useLogHistogram } from "@/components/log/use-log-histogram";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ApiError } from "@/lib/api";
import { getDebugFilters, type DebugFilterOptions } from "@/lib/api-debug";
import {
  DEFAULT_LOG_FILTERS,
  logFiltersKey,
  type LogFilters,
  logViewToParams,
  parseLogView,
  type LogView,
} from "@/lib/log";
import type { LogRange } from "@/lib/log-range";
import { cn } from "@/lib/utils";
import { messageOf } from "@/lib/use-poll";

// Keys are ignored while the focus is in a field, so typing or choosing never moves to another row.
function isEditable(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest("input, textarea, select, [contenteditable='true']") !== null;
}

// The side panel: beside the list on wide screens (a width that grows with the window, 420 to 640 px), a full-width
// overlay on narrow ones. The grid column and the panel use the same width. Tailwind needs whole class names here.
const PANEL_CLASS =
  "fixed inset-0 z-40 overflow-y-auto rounded-none border-0 lg:sticky lg:top-4 lg:inset-auto lg:z-auto lg:max-h-[calc(100dvh-2rem)] lg:rounded-md lg:border lg:w-[clamp(420px,34vw,640px)]";
const GRID_WITH_PANEL = "lg:grid-cols-[minmax(0,1fr)_clamp(420px,34vw,640px)]";

// The proxy's events, newest first: a time range with a histogram, filters and search in the URL, and a side panel
// for the selected row. The list holds still while a row is open, so the rows do not move under the selection.
export function LogPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const view = useMemo(() => parseLogView(searchParams), [searchParams]);
  const { filters, range, group } = view;
  const [paused, setPaused] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [options, setOptions] = useState<DebugFilterOptions | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const feed = useLogFeed(filters, range, paused || openId !== null);
  const chart = useLogHistogram(filters, range);
  const openRow = feed.rows.find((row) => row.id === openId) ?? null;
  const empty = feed.loaded && feed.rows.length === 0 && feed.error === null;
  const otherFilters = logFiltersKey({ ...filters, q: "" }) !== "";

  useEffect(() => {
    let current = true;
    getDebugFilters().then(
      (value) => {
        if (current) setOptions(value);
      },
      (err: unknown) => {
        if (current) setNotice(messageOf(err));
      },
    );
    return () => {
      current = false;
    };
  }, []);

  // Esc closes the panel; up and down move to the previous or next loaded row.
  useEffect(() => {
    if (openId === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditable(event.target)) return;
      if (event.key === "Escape") {
        setOpenId(null);
        return;
      }
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      event.preventDefault();
      const index = feed.rows.findIndex((row) => row.id === openId);
      const next = feed.rows[index + (event.key === "ArrowUp" ? -1 : 1)];
      if (index !== -1 && next) setOpenId(next.id);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openId, feed.rows]);

  // Every change goes into the URL, so the view can be shared and reloaded.
  const patchView = (patch: (current: LogView) => LogView) =>
    setSearchParams((prev) => logViewToParams(patch(parseLogView(prev))), { replace: true });
  const changeFilters = (change: Partial<LogFilters>) =>
    patchView((v) => ({ ...v, filters: { ...v.filters, ...change } }));
  const changeRange = (next: LogRange) => patchView((v) => ({ ...v, range: next }));
  const changeGroup = (on: boolean) => patchView((v) => ({ ...v, group: on }));
  // Reset clears the filters and keeps the time range and the grouping.
  const resetFilters = () => patchView((v) => ({ ...v, filters: DEFAULT_LOG_FILTERS }));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">Log</h1>
          <p className="text-sm text-muted-foreground">
            What the proxy did, newest first. Metadata only: no prompt text and no keys.
          </p>
        </div>
        <Button variant={paused ? "outline" : "secondary"} size="sm" onClick={() => setPaused((p) => !p)}>
          {paused ? "Paused" : "Live"}
        </Button>
      </div>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 pb-1">
          <CardTitle>Requests over time</CardTitle>
          <RangeSelect range={range} onChange={changeRange} />
        </CardHeader>
        <CardContent className="pb-3">
          <LogHistogram
            data={chart.data}
            error={chart.error}
            onPick={(picked) => changeRange({ kind: "custom", from: picked.from, to: picked.to })}
          />
        </CardContent>
      </Card>

      <LogFilterBar filters={filters} options={options} onChange={changeFilters} onReset={resetFilters} />

      {notice && (
        <p role="status" className="text-sm text-muted-foreground">
          {notice}
        </p>
      )}

      {feed.error && (
        <p role="alert" className="text-sm text-destructive">
          {feed.error instanceof ApiError ? feed.error.message : "API unreachable: the admin API did not answer."}
        </p>
      )}

      {empty && filters.q !== "" && (
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-6 text-sm">
            <p className="text-muted-foreground">No events match “{filters.q}” in this range.</p>
            <Button variant="ghost" size="sm" onClick={() => changeFilters({ q: "" })}>
              Clear search
            </Button>
          </CardContent>
        </Card>
      )}
      {empty && filters.q === "" && otherFilters && (
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-6 text-sm">
            <p className="text-muted-foreground">No events match these filters.</p>
            <Button variant="ghost" size="sm" onClick={resetFilters}>
              Reset filters
            </Button>
          </CardContent>
        </Card>
      )}
      {empty && filters.q === "" && !otherFilters && (
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-6 text-sm">
            <p className="text-muted-foreground">
              No events in this range. Widen the range, or send a request through the proxy and it appears here within a
              second.
            </p>
            {!(range.kind === "preset" && range.preset === "30d") && (
              <Button variant="ghost" size="sm" onClick={() => changeRange({ kind: "preset", preset: "30d" })}>
                Show the last 30 d
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      <div className={cn("grid items-start gap-6", openRow !== null && GRID_WITH_PANEL)}>
        {feed.rows.length > 0 && (
          <Card className="min-w-0">
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
              <CardTitle>Events</CardTitle>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={group}
                  onChange={(event) => changeGroup(event.target.checked)}
                  className="size-4 accent-primary"
                />
                Group by status
              </label>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <LogTable rows={feed.rows} selectedId={openRow?.id ?? null} onOpen={setOpenId} grouped={group} />
              {feed.hasMore && (
                <div className="flex justify-center">
                  <Button variant="outline" size="sm" onClick={() => void feed.loadMore()} disabled={feed.loadingMore}>
                    {feed.loadingMore ? "Loading…" : "Load older"}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {openRow !== null && (
          <LogPanel row={openRow} onClose={() => setOpenId(null)} className={PANEL_CLASS} />
        )}
      </div>
    </div>
  );
}
