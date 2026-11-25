import { RawValue } from "@/components/ui/raw-value";
import { Token } from "@/components/ui/token";
import { lineDiff, type DiffLine } from "@/lib/linediff";
import { cn } from "@/lib/utils";
import { markSegments } from "./mark-values";

interface SideProps {
  title: string;
  lines: DiffLine[];
  // The texts to mark in this side: real values (coral underline) or placeholders (tokens).
  marks: string[];
  kind: "raw" | "token";
  className?: string;
}

// One side of the diff. Each line is a block, so changed lines can be tinted. Long lines wrap; the block scrolls up and down.
function Side({ title, lines, marks, kind, className }: SideProps) {
  return (
    <section aria-label={title} className={cn("min-w-0 p-3.5", className)}>
      <h3 className="mb-2 text-[12.5px] font-medium text-text-3">{title}</h3>
      <pre className="max-h-[50dvh] overflow-y-auto font-mono text-[13px] leading-[1.8] whitespace-pre-wrap break-words">
        {lines.map((line, i) => (
          <span
            key={i}
            data-changed={line.changed ? "true" : "false"}
            className={cn("block px-1", line.changed && "bg-warning/10")}
          >
            {line.text === "" ? (
              " "
            ) : (
              markSegments(line.text, marks).map((segment, j) =>
                !segment.marked ? (
                  <span key={j}>{segment.text}</span>
                ) : kind === "raw" ? (
                  <RawValue key={j}>{segment.text}</RawValue>
                ) : (
                  <Token key={j}>{segment.text}</Token>
                ),
              )
            )}
          </span>
        ))}
      </pre>
    </section>
  );
}

interface DiffViewProps {
  original: string;
  cleaned: string;
  // The matched real values and the placeholders that replaced them.
  values: string[];
  placeholders: string[];
}

// What the client sent (real values underlined in coral) next to what would go upstream (placeholders as tokens).
// Lines that differ are tinted on both sides. Below 1100 px the two sides stack.
export function DiffView({ original, cleaned, values, placeholders }: DiffViewProps) {
  const diff = lineDiff(original, cleaned);
  return (
    <div className="grid grid-cols-1 overflow-hidden rounded-xl border border-line min-[1100px]:grid-cols-2">
      <Side
        title="Sent by the client"
        lines={diff.left}
        marks={values}
        kind="raw"
        className="bg-raw/[0.035] max-[1099px]:border-b max-[1099px]:border-line min-[1100px]:border-r min-[1100px]:border-line"
      />
      <Side title="Would be sent upstream" lines={diff.right} marks={placeholders} kind="token" />
    </div>
  );
}
