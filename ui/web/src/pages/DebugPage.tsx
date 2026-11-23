import { useState } from "react";
import { DebugDetail } from "@/components/debug/debug-detail";
import { DebugList } from "@/components/debug/debug-list";
import { EmptyState } from "@/components/debug/empty-state";
import { useDebugFeed } from "@/components/debug/use-debug-feed";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { clearDebug } from "@/lib/api";
import { messageOf } from "@/lib/use-poll";

// Master/detail view of the debug listener's stored payloads.
export function DebugPage() {
  const [paused, setPaused] = useState(false);
  const feed = useDebugFeed(paused);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // Until a row is picked, the newest one is shown.
  const selected = feed.events.find((e) => e.id === selectedId) ?? feed.events[0] ?? null;

  const clearAll = async () => {
    setClearing(true);
    try {
      const { deleted } = await clearDebug();
      feed.removeAll();
      setSelectedId(null);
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
          <Button variant="destructive" size="sm" onClick={() => setConfirmOpen(true)} disabled={feed.events.length === 0}>
            Clear all debug data
          </Button>
        </div>
      </div>

      {notice && (
        <p role="status" className="text-sm text-muted-foreground">
          {notice}
        </p>
      )}

      {feed.loaded && feed.events.length === 0 && !feed.error ? (
        <EmptyState />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[360px_minmax(0,1fr)]">
          <DebugList
            events={feed.events}
            selectedId={selected?.id ?? null}
            onSelect={setSelectedId}
            loaded={feed.loaded}
            error={feed.error}
            hasMore={feed.hasMore}
            loadingMore={feed.loadingMore}
            onLoadMore={() => void feed.loadMore()}
          />
          {selected && <DebugDetail event={selected} />}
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
