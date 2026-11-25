import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { READ_ONLY_TIP, useCanWrite } from "@/components/auth/auth-context";
import { DebugDialog } from "@/components/debug/debug-dialog";
import { EmptyState } from "@/components/debug/empty-state";
import { FilterBar } from "@/components/debug/filter-bar";
import { type DebugFilters, debugFiltersToParams, filtersActive, parseDebugFilters } from "@/components/debug/filters";
import { RunsTable } from "@/components/debug/runs-table";
import { useDebugFeed } from "@/components/debug/use-debug-feed";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { clearDebugRuns, getDebugFilters, type DebugFilterOptions } from "@/lib/api-debug";
import { messageOf } from "@/lib/use-poll";

// Debug runs: a filter bar, a table of runs and a dialog with one run's input and cleaned payload.
export function DebugPage() {
  const canWrite = useCanWrite();
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo(() => parseDebugFilters(searchParams), [searchParams]);
  const [paused, setPaused] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [options, setOptions] = useState<DebugFilterOptions | null>(null);

  const feed = useDebugFeed(filters, paused || openId !== null || confirmOpen);
  const openRun = feed.runs.find((run) => run.id === openId) ?? null;
  const active = filtersActive(filters);
  const empty = feed.loaded && feed.runs.length === 0 && !feed.error;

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
  const change = (patch: Partial<DebugFilters>) =>
    setSearchParams((prev) => debugFiltersToParams({ ...parseDebugFilters(prev), ...patch }), { replace: true });
  const reset = () => setSearchParams(new URLSearchParams(), { replace: true });

  // Moves the dialog to the previous (-1) or next (+1) loaded run.
  const step = (delta: -1 | 1) => {
    if (openRun === null) return;
    const index = feed.runs.findIndex((run) => run.id === openRun.id);
    const next = feed.runs[index + delta];
    if (next) setOpenId(next.id);
  };

  const clearAll = async () => {
    setClearing(true);
    try {
      const { deleted } = await clearDebugRuns();
      feed.removeAll();
      setOpenId(null);
      setNotice(`Deleted ${deleted} debug ${deleted === 1 ? "row" : "rows"}.`);
      setConfirmOpen(false);
    } catch (err) {
      setNotice(messageOf(err));
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">Debug</h1>
          <p className="text-sm text-muted-foreground">Payloads stored by the debug listener, before and after cleaning.</p>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <Switch id="debug-pause" checked={paused} onCheckedChange={setPaused} />
            <Label htmlFor="debug-pause">Pause auto refresh</Label>
          </div>
          <Button
            variant="destructive"
            size="sm"
            onClick={() => setConfirmOpen(true)}
            disabled={feed.runs.length === 0 || !canWrite}
            title={canWrite ? undefined : READ_ONLY_TIP}
          >
            Clear all debug data
          </Button>
        </div>
      </div>

      <FilterBar filters={filters} options={options} onChange={change} onReset={reset} />

      {notice && (
        <p role="status" className="text-sm text-muted-foreground">
          {notice}
        </p>
      )}

      {empty && !active && <EmptyState />}
      {empty && active && (
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-6 text-sm">
            <p className="text-muted-foreground">No runs match these filters.</p>
            <Button variant="ghost" size="sm" onClick={reset}>
              Reset filters
            </Button>
          </CardContent>
        </Card>
      )}
      {!empty && (
        <Card>
          <CardHeader>
            <CardTitle>Runs</CardTitle>
          </CardHeader>
          <CardContent>
            <RunsTable
              runs={feed.runs}
              selectedId={openRun?.id ?? null}
              onOpen={setOpenId}
              loaded={feed.loaded}
              error={feed.error}
              hasMore={feed.hasMore}
              loadingMore={feed.loadingMore}
              onLoadMore={() => void feed.loadMore()}
            />
          </CardContent>
        </Card>
      )}

      <DebugDialog run={openRun} onClose={() => setOpenId(null)} onStep={step} />

      <Dialog open={confirmOpen} onOpenChange={(open) => !clearing && setConfirmOpen(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Clear all debug data?</DialogTitle>
            <DialogDescription>
              Every stored debug row, with its original and cleaned payloads, is deleted. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)} disabled={clearing}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => void clearAll()} disabled={clearing}>
              {clearing ? "Clearing…" : "Clear all"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
