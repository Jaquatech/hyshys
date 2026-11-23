import { cn } from "@/lib/utils";

export const DEFAULT_HOURS = 24;

export const WINDOWS = [
  { hours: 1, label: "1 h" },
  { hours: 24, label: "24 h" },
  { hours: 168, label: "7 d" },
] as const;

// "Last 24 h" and the like, for card titles.
export function windowTitle(hours: number): string {
  const found = WINDOWS.find((w) => w.hours === hours);
  return `Last ${found ? found.label : `${hours} h`}`;
}

// Segmented control for the time window. Each button sets the hours of every stats call.
export function WindowSelect({ value, onChange }: { value: number; onChange: (hours: number) => void }) {
  return (
    <div role="group" aria-label="Time window" className="inline-flex rounded-md border border-border p-0.5">
      {WINDOWS.map((w) => {
        const selected = w.hours === value;
        return (
          <button
            key={w.hours}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(w.hours)}
            className={cn(
              "rounded px-3 py-1 text-sm transition-colors",
              selected ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {w.label}
          </button>
        );
      })}
    </div>
  );
}
