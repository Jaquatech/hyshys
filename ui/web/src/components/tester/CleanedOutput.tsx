import { useMemo, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { copyToClipboard, highlightClass, labelColors, segmentCleaned } from "@/lib/tester";
import type { TestMatch } from "@/lib/types";

interface CleanedOutputProps {
  cleaned: string;
  matches: readonly TestMatch[];
}

// The text after anonymising. Placeholders are coloured like the marks of their label.
export function CleanedOutput({ cleaned, matches }: CleanedOutputProps) {
  const segments = useMemo(() => segmentCleaned(cleaned, matches), [cleaned, matches]);
  const colors = useMemo(() => labelColors(matches), [matches]);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");

  const copy = async () => {
    const ok = await copyToClipboard(cleaned);
    setCopyState(ok ? "copied" : "failed");
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-muted-foreground" role="status">
          {copyState === "copied" ? "Copied to clipboard." : copyState === "failed" ? "Copy is not available here." : ""}
        </span>
        <Button variant="outline" size="sm" onClick={copy} disabled={cleaned === ""}>
          {copyState === "copied" ? <Check aria-hidden /> : <Copy aria-hidden />}
          Copy
        </Button>
      </div>
      <pre className="min-h-16 whitespace-pre-wrap break-words rounded-md border border-border bg-background p-3 font-mono text-sm leading-relaxed text-foreground">
        {segments.map((s, i) =>
          s.label === undefined ? (
            <span key={i}>{s.text}</span>
          ) : (
            <span key={i} className={`rounded-sm px-0.5 ${highlightClass(colors.get(s.label) ?? 0)}`}>
              {s.text}
            </span>
          ),
        )}
      </pre>
    </div>
  );
}
