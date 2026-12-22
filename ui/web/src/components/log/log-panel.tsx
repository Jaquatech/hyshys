import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { X } from "lucide-react";
import { CopyButton } from "@/components/debug/copy-button";
import { Badge } from "@/components/ui/badge";
import { buttonVariants, Button } from "@/components/ui/button";
import { Token } from "@/components/ui/token";
import {
  errorText,
  explainTrafficError,
  hushedTokens,
  modeBadge,
  modeText,
  resultText,
  statusTone,
  TONE_CLASS,
  TONE_DOT_CLASS,
  type TrafficEvent,
} from "@/lib/log";
import { localTime, relativeTime } from "@/lib/time";
import { cn } from "@/lib/utils";

// Link to the Inspector with the same client and model (its filters are read from the URL).
export function debugHref(row: Pick<TrafficEvent, "client" | "model">): string {
  const params = new URLSearchParams();
  if (row.client) params.set("client", row.client);
  if (row.model) params.set("model", row.model);
  const qs = params.toString();
  return qs === "" ? "/inspector" : `/inspector?${qs}`;
}

function Field({ term, children }: { term: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-text-3">{term}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

interface LogPanelProps {
  row: TrafficEvent;
  onClose: () => void;
  className?: string;
}

// One request with every field, beside the list. Esc and the close button close it; the arrow keys are handled by the page.
export function LogPanel({ row, onClose, className }: LogPanelProps) {
  const tone = statusTone(row);
  // The title: the client and the model when there are any (no empty parts, no stray separators).
  const parts = [row.client ?? "unknown client", row.model].filter((p): p is string => p !== null && p !== "");
  const tokens = hushedTokens(row.hit_rules);
  const explanation = explainTrafficError(row);

  return (
    <aside aria-label="Event details" className={cn("glass-panel flex flex-col gap-4 rounded-xl p-4 text-sm", className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="break-words text-[15px] font-semibold">{parts.join(" · ")}</h2>
          <p className="text-[12.5px] text-text-3">Event #{row.id}</p>
        </div>
        <Button variant="ghost" size="icon" aria-label="Close details" title="Close (Esc)" onClick={onClose}>
          <X />
        </Button>
      </div>

      <p className="flex items-center gap-2 font-medium">
        <span aria-hidden="true" className={cn("size-2 rounded-full", TONE_DOT_CLASS[tone])} />
        <span className={TONE_CLASS[tone]}>{resultText(row)}</span>
      </p>

      {row.error_detail && (
        <div className="flex min-w-0 flex-col items-stretch gap-2 rounded-lg border border-line bg-ink/40 p-3 font-mono text-[13px] text-raw">
          <span className="block min-w-0 break-words whitespace-pre-wrap">{row.error_detail}</span>
          <CopyButton text={row.error_detail} label="Copy error detail" />
        </div>
      )}

      {explanation && (
        <section
          aria-label="What happened and what to check"
          className="grid gap-2 rounded-lg border border-warning/30 bg-warning/5 p-3 text-xs"
        >
          <h3 className="font-semibold text-foreground">What happened &amp; what to check</h3>
          <p className="text-text-2">{explanation.summary}</p>
          <ul className="list-disc space-y-1 pl-4 text-text-2">
            {explanation.checks.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          {explanation.link && (
            <Link to={explanation.link.to} className="w-fit font-medium text-hush hover:underline">
              {explanation.link.label} →
            </Link>
          )}
        </section>
      )}

      <dl className="grid grid-cols-[minmax(6rem,max-content)_1fr] gap-x-4 gap-y-3">
        <Field term="Time">
          <time dateTime={row.ts}>{localTime(row.ts)}</time>{" "}
          <span className="text-text-3">({relativeTime(row.ts)})</span>
        </Field>
        <Field term="Client">{row.client ?? "—"}</Field>
        <Field term="Model">{row.model ?? "—"}</Field>
        <Field term="Upstream">{row.upstream ?? "—"}</Field>
        <Field term="Status">{row.status ?? "—"}</Field>
        <Field term="Error">{errorText(row)}</Field>
        <Field term="Duration">{row.duration_ms === null ? "—" : `${row.duration_ms} ms`}</Field>
        <Field term="Mode">
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <Badge variant="outline" title={modeText(row)}>
              {modeBadge(row)}
            </Badge>{" "}
            {row.shadow && (
              <>
                <Badge
                  variant="outline"
                  className="border-warning/40 bg-warning/10 text-warning"
                  title="Shadow mode: rules evaluated, original request forwarded unchanged"
                >
                  Shadow
                </Badge>{" "}
              </>
            )}
            <span className="text-text-3">
              {row.shadow ? "Shadow: reports only, request forwarded unchanged" : modeText(row)}
            </span>
          </span>
        </Field>
        {row.mode === "relay" && <Field term="Route">{row.route_id ?? row.model ?? "—"}</Field>}
        <Field term="Rule set">{row.rule_set ?? "—"}</Field>
        <Field term="Session">
          {row.session_id ? <code className="font-mono text-xs">{row.session_id}</code> : "—"}
        </Field>
      </dl>

      <section
        aria-label={row.shadow ? "Would hush in this request (shadow)" : "Hushed in this request"}
        className="flex flex-col gap-2"
      >
        <h3 className="text-[13.5px] font-semibold">
          {row.shadow ? "Would hush in this request (shadow)" : "Hushed in this request"}
        </h3>
        {tokens.length === 0 ? (
          <p className="text-[12.5px] text-text-3">
            {row.error === "rejected"
              ? "Refused before forwarding. Nothing was sent upstream."
              : "Nothing matched. The prompt went out unchanged."}
          </p>
        ) : (
          <ul className="flex flex-wrap gap-1.5">
            {tokens.map((token) => (
              <li key={token}>
                <Token>{token}</Token>
              </li>
            ))}
          </ul>
        )}
        {row.hit_rules.length > 0 && (
          <ul className="flex flex-col gap-0.5 text-[12.5px] text-text-2" aria-label="Rules that hit">
            {row.hit_rules.map((rule) => (
              <li key={rule.rule_name}>
                {rule.label}: {rule.hits} {rule.hits === 1 ? "hit" : "hits"}{" "}
                <span className="text-text-3">({rule.rule_name})</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="text-[12.5px] text-text-3">
        Values are never logged. To see the text, send the same request to the debug URL and open it in Inspector.
      </p>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link to={debugHref(row)} className={buttonVariants({ variant: "outline", size: "sm" })}>
          Dry runs for this client and model
        </Link>
        <p className="text-[12.5px] text-text-3">↑ ↓ previous or next row · Esc closes</p>
      </div>
    </aside>
  );
}
