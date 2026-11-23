import { useMemo, useState, type KeyboardEvent } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { DebugRun } from "@/lib/api-debug";
import { formatPayload } from "@/lib/payload";
import { localTime, relativeTime } from "@/lib/time";
import { CompareView } from "./compare-view";
import { CopyButton } from "./copy-button";
import { MatchesTable } from "./matches-table";
import { matchViews } from "./run-view";

// A payload block: long lines wrap, and the block scrolls vertically when it is taller than about 40 % of the window.
function Payload({ text }: { text: string }) {
  return (
    <pre className="max-h-[40dvh] overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-border bg-background p-3 font-mono text-xs">
      {text}
    </pre>
  );
}

// Keys are ignored while the focus is in a field, so typing or choosing never moves to another run.
function isEditable(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest("input, textarea, select, [contenteditable='true']") !== null;
}

interface DebugDialogProps {
  // The run to show; null closes the dialog.
  run: DebugRun | null;
  onClose: () => void;
  // Moves to the previous (-1) or next (+1) run in the list.
  onStep: (delta: -1 | 1) => void;
}

// A popup with one run: a fixed header, then tabs (compare, original, cleaned, matches). Only the body scrolls.
export function DebugDialog({ run, onClose, onStep }: DebugDialogProps) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    if (isEditable(event.target)) return;
    event.preventDefault();
    onStep(event.key === "ArrowUp" ? -1 : 1);
  };

  return (
    <Dialog
      open={run !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="flex max-h-[90dvh] w-[min(96vw,1100px)] max-w-none flex-col gap-0 overflow-hidden p-0"
        onKeyDown={onKeyDown}
      >
        {run && <RunDetail run={run} />}
        <p className="shrink-0 px-6 pb-4 text-xs text-muted-foreground">↑ ↓ previous or next run · Esc closes</p>
      </DialogContent>
    </Dialog>
  );
}

function RunDetail({ run }: { run: DebugRun }) {
  const [tab, setTab] = useState("compare");
  const matches = useMemo(() => matchViews(run.matches), [run.matches]);
  const original = useMemo(() => formatPayload(run.original), [run.original]);
  const cleaned = useMemo(() => formatPayload(run.cleaned), [run.cleaned]);
  const marks = matches.flatMap((m) => (m.value === null ? [] : [m.value]));
  const count = matches.length;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <DialogHeader className="shrink-0 px-6 pb-3 pr-12 pt-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <DialogTitle className="break-words">
              {run.client ?? "unknown client"} · {run.model ?? "no model"}
            </DialogTitle>
            <DialogDescription>
              <time dateTime={run.ts} title={localTime(run.ts)}>
                {relativeTime(run.ts)}
              </time>
              {" · "}
              {count} {count === 1 ? "match" : "matches"}
            </DialogDescription>
          </div>
          <div className="flex shrink-0 gap-2">
            <CopyButton text={original} label="Copy original" />
            <CopyButton text={cleaned} label="Copy cleaned" />
          </div>
        </div>
      </DialogHeader>
      <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col px-6">
        <TabsList className="shrink-0 self-start">
          <TabsTrigger value="compare">Compare</TabsTrigger>
          <TabsTrigger value="original">Original</TabsTrigger>
          <TabsTrigger value="cleaned">Cleaned</TabsTrigger>
          <TabsTrigger value="matches">Matches</TabsTrigger>
        </TabsList>
        <TabsContent value="compare" className="min-h-0 flex-1 overflow-y-auto pb-4">
          <CompareView original={original} cleaned={cleaned} marks={marks} />
        </TabsContent>
        <TabsContent value="original" className="min-h-0 flex-1 overflow-y-auto pb-4">
          <Payload text={original} />
        </TabsContent>
        <TabsContent value="cleaned" className="min-h-0 flex-1 overflow-y-auto pb-4">
          <Payload text={cleaned} />
        </TabsContent>
        <TabsContent value="matches" className="min-h-0 flex-1 overflow-y-auto pb-4">
          <MatchesTable matches={matches} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
