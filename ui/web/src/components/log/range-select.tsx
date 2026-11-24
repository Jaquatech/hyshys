import { Label } from "@/components/ui/label";
import { type LogRange, RANGE_PRESETS, rangeMs } from "@/lib/log-range";
import { cn } from "@/lib/utils";

const INPUT_CLASS =
  "h-9 rounded-md border border-input bg-background px-2 text-sm shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";

// "2026-01-10T14:00" in the viewer's local time, the value format of datetime-local inputs.
export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

interface RangeSelectProps {
  range: LogRange;
  onChange: (range: LogRange) => void;
}

// The time range: the presets, or Custom with a from and a to. Choosing Custom starts from the current span, ending now.
export function RangeSelect({ range, onChange }: RangeSelectProps) {
  const custom = () => {
    const now = Date.now();
    onChange({ kind: "custom", from: new Date(now - rangeMs(range)).toISOString(), to: new Date(now).toISOString() });
  };
  // A new time is applied when it is valid and the range stays in order; otherwise the field keeps its value.
  const setBound = (which: "from" | "to", local: string) => {
    if (range.kind !== "custom" || local === "") return;
    const ms = Date.parse(local);
    if (Number.isNaN(ms)) return;
    const next = { ...range, [which]: new Date(ms).toISOString() };
    if (Date.parse(next.from) < Date.parse(next.to)) onChange(next);
  };

  const buttonClass = (selected: boolean) =>
    cn(
      "rounded px-3 py-1 text-sm transition-colors",
      selected ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
    );

  return (
    <div className="flex flex-wrap items-center gap-3">
      <div role="group" aria-label="Time range" className="inline-flex rounded-md border border-border p-0.5">
        {RANGE_PRESETS.map((p) => {
          const selected = range.kind === "preset" && range.preset === p.id;
          return (
            <button
              key={p.id}
              type="button"
              aria-pressed={selected}
              onClick={() => onChange({ kind: "preset", preset: p.id })}
              className={buttonClass(selected)}
            >
              {p.label}
            </button>
          );
        })}
        <button type="button" aria-pressed={range.kind === "custom"} onClick={custom} className={buttonClass(range.kind === "custom")}>
          Custom
        </button>
      </div>

      {range.kind === "custom" && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Label htmlFor="log-from" className="text-xs text-muted-foreground">
            From
          </Label>
          <input
            id="log-from"
            type="datetime-local"
            className={INPUT_CLASS}
            value={toLocalInput(range.from)}
            onChange={(event) => setBound("from", event.target.value)}
          />
          <Label htmlFor="log-to" className="text-xs text-muted-foreground">
            To
          </Label>
          <input
            id="log-to"
            type="datetime-local"
            className={INPUT_CLASS}
            value={toLocalInput(range.to)}
            onChange={(event) => setBound("to", event.target.value)}
          />
        </div>
      )}
    </div>
  );
}
