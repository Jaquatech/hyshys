import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { LogDialog } from "@/components/log/log-dialog";
import { LogFilterBar } from "@/components/log/log-filter-bar";
import { LogTable } from "@/components/log/log-table";
import { useLogFeed } from "@/components/log/use-log-feed";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ApiError } from "@/lib/api";
import { getDebugFilters, type DebugFilterOptions } from "@/lib/api-debug";
import { logFiltersActive, logFiltersToParams, parseLogFilters, type LogFilters } from "@/lib/log";
import { messageOf } from "@/lib/use-poll";

// The proxy's events, newest first: live rows on top (paused or not), filters in the URL, a detail dialog per row.
export function LogPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo(() => parseLogFilters(searchParams), [searchParams]);
  const [paused, setPaused] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [options, setOptions] = useState<DebugFilterOptions | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Like the Debug page, the list holds still while a row is open, so the rows do not move under the dialog.
  const feed = useLogFeed(filters, paused || openId !== null);
  const openRow = feed.rows.find((row) => row.id === openId) ?? null;
  const active = logFiltersActive(filters);
  const empty = feed.loaded && feed.rows.length === 0 && feed.error === null;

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

  // A change of one or more filters goes into the URL, so the view can be shared and reloaded.
  const change = (patch: Partial<LogFilters>) =>
    setSearchParams((prev) => logFiltersToParams({ ...parseLogFilters(prev), ...patch }), { replace: true });
  const reset = () => setSearchParams(new URLSearchParams(), { replace: true });

  // Moves the dialog to the previous (-1) or next (+1) loaded row.
  const step = (delta: -1 | 1) => {
    if (openRow === null) return;
    const index = feed.rows.findIndex((row) => row.id === openRow.id);
    const next = feed.rows[index + delta];
    if (next) setOpenId(next.id);
  };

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

      <LogFilterBar filters={filters} options={options} onChange={change} onReset={reset} />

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

      {empty && !active && (
        <Card>
          <CardContent className="pt-6 text-sm">
            <p className="text-muted-foreground">
              No events yet. Send a request through the proxy and it appears here within a second.
            </p>
          </CardContent>
        </Card>
      )}
      {empty && active && (
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-6 text-sm">
            <p className="text-muted-foreground">No events match these filters.</p>
            <Button variant="ghost" size="sm" onClick={reset}>
              Reset filters
            </Button>
          </CardContent>
        </Card>
      )}

      {feed.rows.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Events</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <LogTable rows={feed.rows} selectedId={openRow?.id ?? null} onOpen={setOpenId} />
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

      <LogDialog row={openRow} onClose={() => setOpenId(null)} onStep={step} />
    </div>
  );
}
