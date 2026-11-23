import { lineDiff, type DiffLine } from "@/lib/linediff";
import { cn } from "@/lib/utils";

function Column({ title, lines }: { title: string; lines: DiffLine[] }) {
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
            {line.text === "" ? " " : line.text}
          </div>
        ))}
      </div>
    </section>
  );
}

// The original and cleaned text next to each other; lines that differ are tinted on both sides.
export function SideBySide({ original, cleaned }: { original: string; cleaned: string }) {
  const diff = lineDiff(original, cleaned);
  return (
    <div className="flex flex-col gap-4 md:flex-row">
      <Column title="Original" lines={diff.left} />
      <Column title="Cleaned" lines={diff.right} />
    </div>
  );
}
