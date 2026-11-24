import type { ReactNode, KeyboardEvent } from "react";
import { Link } from "react-router-dom";
import { buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { LogEvent } from "@/lib/api-log";
import { errorLabel, statusLabel, statusTone, TONE_CLASS } from "@/lib/log";
import { localTime, relativeTime } from "@/lib/time";
import { cn } from "@/lib/utils";

// Keys are ignored while the focus is in a field, so typing or choosing never moves to another row.
function isEditable(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest("input, textarea, select, [contenteditable='true']") !== null;
}

// Link to the Debug page with the same client and model (its filters are read from the URL).
export function debugHref(row: Pick<LogEvent, "client" | "model">): string {
  const params = new URLSearchParams();
  if (row.client) params.set("client", row.client);
  if (row.model) params.set("model", row.model);
  const qs = params.toString();
  return qs === "" ? "/debug" : `/debug?${qs}`;
}

function Field({ term, children }: { term: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{term}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

interface LogDialogProps {
  // The row to show; null closes the dialog.
  row: LogEvent | null;
  onClose: () => void;
  // Moves to the previous (-1) or next (+1) row in the table.
  onStep: (delta: -1 | 1) => void;
}

// One event with every field. Up and down move to the neighbouring rows; Esc closes (the dialog does that).
export function LogDialog({ row, onClose, onStep }: LogDialogProps) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    if (isEditable(event.target)) return;
    event.preventDefault();
    onStep(event.key === "ArrowUp" ? -1 : 1);
  };

  return (
    <Dialog
      open={row !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[90dvh] w-[min(96vw,720px)] max-w-none overflow-y-auto" onKeyDown={onKeyDown}>
        {row && <LogDetail row={row} />}
        <p className="pt-2 text-xs text-muted-foreground">↑ ↓ previous or next row · Esc closes</p>
      </DialogContent>
    </Dialog>
  );
}

function LogDetail({ row }: { row: LogEvent }) {
  const tone = TONE_CLASS[statusTone(row)];
  return (
    <>
      <DialogHeader>
        <DialogTitle className="break-words">
          <span className={tone}>{statusLabel(row)}</span> · {row.client ?? "unknown client"} · {row.model ?? "no model"}
        </DialogTitle>
        <DialogDescription>Event #{row.id}</DialogDescription>
      </DialogHeader>

      <dl className="grid grid-cols-[minmax(7rem,max-content)_1fr] gap-x-4 gap-y-3 text-sm">
        <Field term="Time">
          <time dateTime={row.ts}>{localTime(row.ts)}</time>{" "}
          <span className="text-muted-foreground">({relativeTime(row.ts)})</span>
        </Field>
        <Field term="Client">{row.client ?? "—"}</Field>
        <Field term="Model">{row.model ?? "—"}</Field>
        <Field term="Upstream">{row.upstream ?? "—"}</Field>
        <Field term="Status">
          <span className={cn("font-medium", tone)}>{row.status ?? "—"}</span>
        </Field>
        <Field term="Error">
          {row.error === null ? "—" : `${errorLabel(row)} (${row.error})`}
        </Field>
        <Field term="Error detail">
          {row.error_detail ? <span className="whitespace-pre-wrap">{row.error_detail}</span> : "—"}
        </Field>
        <Field term="Duration">{row.duration_ms === null ? "—" : `${row.duration_ms} ms`}</Field>
        <Field term="Hits">{row.hits}</Field>
        <Field term="Rules that hit">
          {row.hit_rules.length === 0 ? (
            "none"
          ) : (
            <ul className="flex flex-col gap-0.5">
              {row.hit_rules.map((rule) => (
                <li key={rule.rule_name}>
                  {rule.label}: {rule.hits} {rule.hits === 1 ? "hit" : "hits"}{" "}
                  <span className="text-muted-foreground">({rule.rule_name})</span>
                </li>
              ))}
            </ul>
          )}
        </Field>
        <Field term="Session">
          {row.session_id ? <code className="font-mono text-xs">{row.session_id}</code> : "—"}
        </Field>
      </dl>

      <div className="pt-2">
        <Link to={debugHref(row)} className={buttonVariants({ variant: "outline", size: "sm" })}>
          Debug runs for this client and model
        </Link>
      </div>
    </>
  );
}
