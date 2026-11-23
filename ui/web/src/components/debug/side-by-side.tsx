import { lineDiff, type DiffLine } from "@/lib/linediff";
import { cn } from "@/lib/utils";
import { markSegments } from "./mark-values";

function Column({ title, lines, marks }: { title: string; lines: DiffLine[]; marks: string[] }) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-1 flex-col gap-2">
      <h3 className="text-sm font-medium text-muted-foreground">{title}</h3>
      <div className="max-h-[60vh] overflow-auto rounded-md border border-border bg-background p-3 font-mono text-xs">
        {lines.map((line, i) => (
          <div
            key={i}
            data-changed={line.changed ? "true" : "false"}
            className={cn("whitespace-pre px-1", line.changed && "bg-warning/15")}
          >
            {line.text === "" ? (
              " "
            ) : (
              markSegments(line.text, marks).map((segment, j) =>
                segment.marked ? (
                  <mark key={j} className="rounded-sm bg-primary/25 text-foreground">
                    {segment.text}
                  </mark>
                ) : (
                  <span key={j}>{segment.text}</span>
                ),
              )
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

// The original and cleaned text next to each other; lines that differ are tinted on both sides.
// The matched values are marked in the original text.
export function SideBySide({
  original,
  cleaned,
  marks,
}: {
  original: string;
  cleaned: string;
  marks: string[];
}) {
  const diff = lineDiff(original, cleaned);
  return (
    <div className="flex flex-col gap-4 md:flex-row">
      <Column title="Original" lines={diff.left} marks={marks} />
      <Column title="Cleaned" lines={diff.right} marks={[]} />
    </div>
  );
}
