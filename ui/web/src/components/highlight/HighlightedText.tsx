import { useMemo, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { highlightClass, labelColors, toCharMatches } from "@/lib/tester";
import type { TestMatch } from "@/lib/types";

interface HighlightedTextProps {
  text: string;
  matches: readonly TestMatch[];
  // Index into `matches` of the match to emphasise (for example the row under the pointer).
  activeIndex?: number | null;
  // Called with the match index on enter, and null on leave.
  onHover?: (index: number | null) => void;
}

// Shows the text with each match in a <mark>. Matches with the same label share a colour.
// Invalid or overlapping matches are skipped (see toCharMatches), so bad engine data never breaks the view.
export function HighlightedText({ text, matches, activeIndex = null, onHover }: HighlightedTextProps) {
  const marks = useMemo(() => toCharMatches(text, matches), [text, matches]);
  const colors = useMemo(() => labelColors(matches), [matches]);

  const nodes: ReactNode[] = [];
  let pos = 0;
  for (const m of marks) {
    if (m.charStart > pos) nodes.push(text.slice(pos, m.charStart));
    nodes.push(
      <mark
        key={m.index}
        data-match-index={m.index}
        title={`${m.rule_name} → ${m.placeholder}`}
        onMouseEnter={onHover ? () => onHover(m.index) : undefined}
        onMouseLeave={onHover ? () => onHover(null) : undefined}
        className={cn(
          "rounded-sm px-0.5",
          highlightClass(colors.get(m.label) ?? 0),
          activeIndex === m.index && "ring-2 ring-ring",
        )}
      >
        {text.slice(m.charStart, m.charEnd)}
      </mark>,
    );
    pos = m.charEnd;
  }
  if (pos < text.length) nodes.push(text.slice(pos));

  return (
    <pre className="min-h-16 whitespace-pre-wrap break-words rounded-md border border-border bg-background p-3 font-mono text-sm leading-relaxed text-foreground">
      {nodes}
    </pre>
  );
}
