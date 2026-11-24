import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { X } from "lucide-react";
import { CopyButton } from "@/components/debug/copy-button";
import { buttonVariants, Button } from "@/components/ui/button";
import type { LogEvent } from "@/lib/api-log";
import { errorText, statusLabel, statusTone, TONE_CLASS } from "@/lib/log";
import { localTime, relativeTime } from "@/lib/time";
import { cn } from "@/lib/utils";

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

interface LogPanelProps {
  row: LogEvent;
  onClose: () => void;
  className?: string;
}

// One event with every field, beside the list. Esc and the close button close it; the arrow keys are handled by the page.
export function LogPanel({ row, onClose, className }: LogPanelProps) {
  const tone = TONE_CLASS[statusTone(row)];
  // The title: the status, then the client and the model when there are any (no empty parts, no stray separators).
  const parts = [row.client ?? "unknown client", row.model].filter((p): p is string => p !== null && p !== "");

  return (
    <aside
      aria-label="Event details"
      className={cn(
        "flex flex-col gap-4 rounded-md border border-border bg-card p-4 text-sm text-card-foreground",
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="break-words text-base font-semibold">
            <span className={tone}>{statusLabel(row)}</span>
            {parts.map((part, i) => (
              <span key={i}> · {part}</span>
            ))}
          </h2>
          <p className="text-xs text-muted-foreground">Event #{row.id}</p>
        </div>
        <Button variant="ghost" size="icon" aria-label="Close details" title="Close (Esc)" onClick={onClose}>
          <X />
        </Button>
      </div>

      <dl className="grid grid-cols-[minmax(7rem,max-content)_1fr] gap-x-4 gap-y-3">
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
        <Field term="Error">{errorText(row)}</Field>
        <Field term="Error detail">
          {row.error_detail ? (
            <div className="flex min-w-0 flex-col items-stretch gap-2">
              <span className="block min-w-0 break-words whitespace-pre-wrap">{row.error_detail}</span>
              <CopyButton text={row.error_detail} label="Copy error detail" />
            </div>
          ) : (
            "—"
          )}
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

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link to={debugHref(row)} className={buttonVariants({ variant: "outline", size: "sm" })}>
          Debug runs for this client and model
        </Link>
        <p className="text-xs text-muted-foreground">↑ ↓ previous or next row · Esc closes</p>
      </div>
    </aside>
  );
}
