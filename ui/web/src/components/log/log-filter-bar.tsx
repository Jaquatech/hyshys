import type { ReactNode } from "react";
import { LogSearch } from "@/components/log/log-search";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { DebugFilterOptions } from "@/lib/api-debug";
import { type LogFilters, STATUS_OPTIONS, toggleStatus } from "@/lib/log";
import { cn } from "@/lib/utils";

const SELECT_CLASS =
  "h-9 min-w-[9rem] rounded-md border border-input bg-background px-3 text-sm shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";

interface LogFilterBarProps {
  filters: LogFilters;
  options: DebugFilterOptions | null;
  onChange: (patch: Partial<LogFilters>) => void;
  onReset: () => void;
}

// A select's values, plus the current value when the options no longer list it (so the URL still shows it).
function optionsWith(values: string[] | undefined, current: string): string[] {
  const list = values ?? [];
  return current !== "" && !list.includes(current) ? [current, ...list] : list;
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </Label>
      {children}
    </div>
  );
}

// Filters of the Log page: status chips, the client, model and upstream menus, the search, errors only and Reset.
// Every change goes up through onChange.
export function LogFilterBar({ filters, options, onChange, onReset }: LogFilterBarProps) {
  const selects: { id: string; label: string; key: "client" | "model" | "upstream"; values: string[] }[] = [
    { id: "log-client", label: "Client", key: "client", values: optionsWith(options?.clients, filters.client) },
    { id: "log-model", label: "Model", key: "model", values: optionsWith(options?.models, filters.model) },
    { id: "log-upstream", label: "Upstream", key: "upstream", values: optionsWith(options?.upstreams, filters.upstream) },
  ];

  return (
    <div role="search" aria-label="Log filters" className="flex flex-wrap items-end gap-3">
      <div className="flex flex-col gap-1">
        <span className="text-xs text-muted-foreground">Status</span>
        <div role="group" aria-label="Status" className="flex flex-wrap gap-1.5">
          {STATUS_OPTIONS.map((option) => {
            const on = filters.status.includes(option.value);
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={on}
                onClick={() => onChange({ status: toggleStatus(filters.status, option.value) })}
                className={cn(
                  "h-9 rounded-full border px-3 text-sm transition-colors",
                  on
                    ? "border-primary bg-primary/15 text-foreground"
                    : "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>

      {selects.map((s) => (
        <Field key={s.id} id={s.id} label={s.label}>
          <select
            id={s.id}
            className={SELECT_CLASS}
            value={filters[s.key]}
            onChange={(event) => onChange({ [s.key]: event.target.value })}
          >
            <option value="">All</option>
            {s.values.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </Field>
      ))}

      <div className="flex flex-col justify-end gap-1">
        <LogSearch value={filters.q} onCommit={(q) => onChange({ q })} />
      </div>

      <div className="flex h-9 items-center gap-2">
        <Switch id="log-errors" checked={filters.errors} onCheckedChange={(checked) => onChange({ errors: checked })} />
        <Label htmlFor="log-errors">Errors only</Label>
      </div>

      <Button variant="ghost" size="sm" onClick={onReset}>
        Reset
      </Button>
    </div>
  );
}
