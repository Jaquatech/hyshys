import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { READ_ONLY_TIP, useCanWrite } from "@/components/auth/auth-context";
import { EmptyState } from "@/components/debug/empty-state";
import { FilterBar } from "@/components/debug/filter-bar";
import { type DebugFilters, debugFiltersToParams, filtersActive, parseDebugFilters } from "@/components/debug/filters";
import { RetentionBanner } from "@/components/debug/retention-banner";
import { RunDetail } from "@/components/debug/run-detail";
import { RunsList } from "@/components/debug/runs-list";
import { useDebugFeed } from "@/components/debug/use-debug-feed";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { clearDebugRuns, getDebugFilters, type DebugFilterOptions } from "@/lib/api-debug";
import { messageOf } from "@/lib/use-poll";

// Keys are ignored while the focus is in a field, so typing or choosing never moves to another run.
function isEditable(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest("input, textarea, select, [contenteditable='true']") !== null;
}

// The Inspector (dry runs): a retention banner, a filter bar, the selected run as a side-by-side diff and the list of
// runs on the right. The newest run is shown until another one is picked; up and down step through the list.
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

  const feed = useDebugFeed(filters, paused || confirmOpen);
  // The picked run, or the newest one while none is picked (or the picked one is gone).
  const openRun = feed.runs.find((run) => run.id === openId) ?? feed.runs[0] ?? null;
  const openIndex = openRun === null ? -1 : feed.runs.findIndex((run) => run.id === openRun.id);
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

  // Moves to the previous (-1, newer) or next (+1, older) loaded run.
  const step = (delta: -1 | 1) => {
    const next = feed.runs[openIndex + delta];
    if (openIndex !== -1 && next) setOpenId(next.id);
  };

  // Up and down step through the runs, as long as no field or dialog has the keys.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      if (isEditable(event.target) || confirmOpen) return;
      event.preventDefault();
      step(event.key === "ArrowUp" ? -1 : 1);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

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
      <PageHeader
        title="Inspector"
        purpose="Requests sent to the debug listener (:8790) are cleaned and kept here instead of being forwarded. Use it to check a tool before you point it at a real provider."
        actions={
          <>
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
          </>
        }
      />

      <RetentionBanner />

      <FilterBar filters={filters} options={options} onChange={change} onReset={reset} />

      {notice && (
        <p role="status" className="text-sm text-text-2">
          {notice}
        </p>
      )}

      {empty && !active && <EmptyState />}
      {empty && active && (
        <Panel className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <p className="text-text-2">No runs match these filters.</p>
          <Button variant="ghost" size="sm" onClick={reset}>
            Reset filters
          </Button>
        </Panel>
      )}
      {!empty && (
        <div className="grid items-start gap-4 min-[1100px]:grid-cols-[minmax(0,1fr)_340px]">
          {openRun !== null && (
            <RunDetail
              key={openRun.id}
              run={openRun}
              hasPrevious={openIndex > 0}
              hasNext={openIndex < feed.runs.length - 1}
              onStep={step}
            />
          )}
          <RunsList
            runs={feed.runs}
            selectedId={openRun?.id ?? null}
            onOpen={setOpenId}
            loaded={feed.loaded}
            error={feed.error}
            hasMore={feed.hasMore}
            loadingMore={feed.loadingMore}
            onLoadMore={() => void feed.loadMore()}
          />
        </div>
      )}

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
