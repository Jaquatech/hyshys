import { lineDiff, type DiffLine } from "@/lib/linediff";
import { cn } from "@/lib/utils";
import { markSegments } from "./mark-values";

// One text block: each line is a span, so changed lines can be tinted. Long lines wrap; the block scrolls up and down.
function Block({ label, lines, marks }: { label: string; lines: DiffLine[]; marks: string[] }) {
  return (
    <section aria-label={label} className="flex min-w-0 flex-col gap-1.5">
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</h3>
      <pre className="max-h-[40dvh] overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-border bg-background p-3 font-mono text-xs">
        {lines.map((line, i) => (
          <span
            key={i}
            data-changed={line.changed ? "true" : "false"}
            className={cn("block px-1", line.changed && "bg-warning/15")}
          >
            {line.text === "" ? (
              " "
            ) : (
              markSegments(line.text, marks).map((segment, j) =>
                segment.marked ? (
                  <mark key={j} className="hl-0 rounded-sm text-foreground">
                    {segment.text}
                  </mark>
                ) : (
                  <span key={j}>{segment.text}</span>
                ),
              )
            )}
          </span>
        ))}
      </pre>
    </section>
  );
}

// The original text on top and the cleaned text directly below it, both full width.
// Lines that differ are tinted on both blocks. The matched values are marked in the original text.
export function CompareView({ original, cleaned, marks }: { original: string; cleaned: string; marks: string[] }) {
  const diff = lineDiff(original, cleaned);
  return (
    <div className="flex flex-col gap-4">
      <Block label="Original" lines={diff.left} marks={marks} />
      <Block label="Cleaned" lines={diff.right} marks={[]} />
    </div>
  );
}
