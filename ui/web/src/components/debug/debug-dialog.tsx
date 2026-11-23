import { useMemo, useState, type KeyboardEvent } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { DebugRun } from "@/lib/api-debug";
import { formatPayload } from "@/lib/payload";
import { localTime, relativeTime } from "@/lib/time";
import { CopyButton } from "./copy-button";
import { MatchesTable } from "./matches-table";
import { matchViews } from "./run-view";
import { SideBySide } from "./side-by-side";

function Payload({ text }: { text: string }) {
  return (
    <pre className="max-h-[60vh] overflow-auto rounded-md border border-border bg-background p-3 font-mono text-xs whitespace-pre">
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

// A large popup with one run: the header, four tabs (side by side, original, cleaned, matches).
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
      <DialogContent className="max-h-[90vh] max-w-5xl overflow-auto" onKeyDown={onKeyDown}>
        {run && <RunDetail run={run} />}
        <p className="text-xs text-muted-foreground">↑ ↓ previous or next run · Esc closes</p>
      </DialogContent>
    </Dialog>
  );
}

function RunDetail({ run }: { run: DebugRun }) {
  const [tab, setTab] = useState("side");
  const matches = useMemo(() => matchViews(run.matches), [run.matches]);
  const original = useMemo(() => formatPayload(run.original), [run.original]);
  const cleaned = useMemo(() => formatPayload(run.cleaned), [run.cleaned]);
  const marks = matches.flatMap((m) => (m.value === null ? [] : [m.value]));
  const count = matches.length;

  return (
    <>
      <DialogHeader className="pr-8">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <DialogTitle>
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
          <div className="flex gap-2">
            <CopyButton text={original} label="Copy original" />
            <CopyButton text={cleaned} label="Copy cleaned" />
          </div>
        </div>
      </DialogHeader>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="side">Side by side</TabsTrigger>
          <TabsTrigger value="original">Original</TabsTrigger>
          <TabsTrigger value="cleaned">Cleaned</TabsTrigger>
          <TabsTrigger value="matches">Matches</TabsTrigger>
        </TabsList>
        <TabsContent value="side">
          <SideBySide original={original} cleaned={cleaned} marks={marks} />
        </TabsContent>
        <TabsContent value="original">
          <Payload text={original} />
        </TabsContent>
        <TabsContent value="cleaned">
          <Payload text={cleaned} />
        </TabsContent>
        <TabsContent value="matches">
          <MatchesTable matches={matches} />
        </TabsContent>
      </Tabs>
    </>
  );
}
