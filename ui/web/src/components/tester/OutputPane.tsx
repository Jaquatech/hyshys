import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { Token } from "@/components/ui/token";
import { formatNanos, type TesterResponse } from "@/lib/api-tester";
import { copyToClipboard, segmentCleaned } from "@/lib/tester";

interface OutputPaneProps {
  data: TesterResponse | null;
  loading: boolean;
}

function reducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// A placeholder chip. When `fresh` it starts blurred and un-blurs once, on its first appearance. The decision is
// taken at mount, so a later re-render does not repeat it.
function HushToken({ text, fresh }: { text: string; fresh: boolean }) {
  const [blurred, setBlurred] = useState(() => fresh && !reducedMotion());
  useEffect(() => {
    if (!blurred) return;
    const frame = requestAnimationFrame(() => setBlurred(false));
    return () => cancelAnimationFrame(frame);
  }, [blurred]);
  return (
    <Token
      data-token={text}
      data-blurred={blurred ? "true" : undefined}
      style={{
        filter: blurred ? "blur(6px)" : "none",
        opacity: blurred ? 0.2 : 1,
        transition: "filter 0.5s ease-out, opacity 0.5s ease-out",
      }}
    >
      {text}
    </Token>
  );
}

// "What the provider receives": the cleaned text with the placeholders as tokens.
export function OutputPane({ data, loading }: OutputPaneProps) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const seen = useRef(new Set<string>());

  const segments = useMemo(() => (data === null ? [] : segmentCleaned(data.cleaned, data.matches)), [data]);
  // Placeholders shown for the first time in this view. Read during render; the effect below records them after.
  const fresh = new Set(segments.filter((s) => s.label !== undefined && !seen.current.has(s.text)).map((s) => s.text));
  useEffect(() => {
    for (const s of segments) if (s.label !== undefined) seen.current.add(s.text);
  }, [segments]);

  const stats = useMemo(() => {
    if (data === null) return "Run the rules to see the result.";
    const distinct = new Set(data.matches.map((m) => m.placeholder)).size;
    const time = formatNanos(data.total_nanos);
    return `${data.matches.length} values hushed · ${distinct} distinct${time === "-" ? "" : ` · ${time}`}`;
  }, [data]);

  const copy = async () => {
    if (data === null) return;
    setCopyState((await copyToClipboard(data.cleaned)) ? "copied" : "failed");
  };

  return (
    <Panel
      title="What the provider receives"
      subtitle={loading ? "Running…" : stats}
      actions={
        <Button variant="outline" size="sm" onClick={copy} disabled={data === null || data.cleaned === ""}>
          {copyState === "copied" ? <Check aria-hidden /> : <Copy aria-hidden />}
          Copy
        </Button>
      }
      className="flex min-h-0 flex-col"
    >
      <div
        aria-live="polite"
        data-testid="output"
        className="min-h-[250px] flex-1 overflow-auto rounded-xl border border-line-2 bg-gradient-to-b from-hush-deep/10 to-black/15 p-3.5 font-mono text-[13.5px] leading-[1.85] whitespace-pre-wrap break-words"
      >
        {data === null ? (
          <span className="text-text-3">The anonymised text appears here.</span>
        ) : (
          segments.map((s, i) =>
            s.label === undefined ? (
              <span key={`${i}:t`}>{s.text}</span>
            ) : (
              <HushToken key={`${i}:${s.text}`} text={s.text} fresh={fresh.has(s.text)} />
            ),
          )
        )}
      </div>
      <p className="mt-2 text-[12.5px] text-text-3" role="status">
        {copyState === "copied" ? "Copied to clipboard." : copyState === "failed" ? "Copy is not available here." : ""}
      </p>
    </Panel>
  );
}
