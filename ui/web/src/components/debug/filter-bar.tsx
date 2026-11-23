import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { DebugFilterOptions } from "@/lib/api-debug";
import { type DebugFilters, RANGE_OPTIONS, SEARCH_MAX_LENGTH } from "./filters";

export const SEARCH_DEBOUNCE_MS = 300;

const SELECT_CLASS =
  "h-9 min-w-[9rem] rounded-md border border-input bg-background px-3 text-sm shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";

interface FilterBarProps {
  filters: DebugFilters;
  options: DebugFilterOptions | null;
  onChange: (patch: Partial<DebugFilters>) => void;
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

// The filters of the debug table, in one row that wraps on small screens. Every change goes up through onChange.
export function FilterBar({ filters, options, onChange, onReset }: FilterBarProps) {
  const [draft, setDraft] = useState(filters.q);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  // The search text goes up after the typing stops for SEARCH_DEBOUNCE_MS.
  useEffect(() => {
    if (draft === filters.q) return;
    const timer = setTimeout(() => onChangeRef.current({ q: draft }), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [draft, filters.q]);

  const clients = optionsWith(options?.clients, filters.client);
  const models = optionsWith(options?.models, filters.model);

  return (
    <div role="search" aria-label="Debug filters" className="flex flex-wrap items-end gap-3">
      <Field id="debug-client" label="Client">
        <select
          id="debug-client"
          className={SELECT_CLASS}
          value={filters.client}
          onChange={(event) => onChange({ client: event.target.value })}
        >
          <option value="">All</option>
          {clients.map((client) => (
            <option key={client} value={client}>
              {client}
            </option>
          ))}
        </select>
      </Field>

      <Field id="debug-model" label="Model">
        <select
          id="debug-model"
          className={SELECT_CLASS}
          value={filters.model}
          onChange={(event) => onChange({ model: event.target.value })}
        >
          <option value="">All</option>
          {models.map((model) => (
            <option key={model} value={model}>
              {model}
            </option>
          ))}
        </select>
      </Field>

      <Field id="debug-range" label="Time range">
        <select
          id="debug-range"
          className={SELECT_CLASS}
          value={filters.range}
          onChange={(event) => onChange({ range: event.target.value as DebugFilters["range"] })}
        >
          {RANGE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </Field>

      {filters.range === "custom" && (
        <>
          <Field id="debug-from" label="From (local)">
            <Input
              id="debug-from"
              type="datetime-local"
              className="w-auto"
              value={filters.from}
              onChange={(event) => onChange({ from: event.target.value })}
            />
          </Field>
          <Field id="debug-to" label="To (local)">
            <Input
              id="debug-to"
              type="datetime-local"
              className="w-auto"
              value={filters.to}
              onChange={(event) => onChange({ to: event.target.value })}
            />
          </Field>
        </>
      )}

      <div className="flex h-9 items-center gap-2">
        <Switch
          id="debug-only-matches"
          checked={filters.onlyMatches}
          onCheckedChange={(checked) => onChange({ onlyMatches: checked })}
        />
        <Label htmlFor="debug-only-matches">Only with matches</Label>
      </div>

      <Field id="debug-search" label="Search payloads">
        <Input
          id="debug-search"
          type="search"
          className="w-56"
          placeholder="Text in the original"
          maxLength={SEARCH_MAX_LENGTH}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
      </Field>

      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          setDraft("");
          onReset();
        }}
      >
        Reset
      </Button>
    </div>
  );
}
