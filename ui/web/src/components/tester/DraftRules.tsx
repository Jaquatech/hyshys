import { useState } from "react";
import { ChevronDown, ChevronRight, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MAX_DRAFTS } from "@/lib/api-tester";
import { coerceLabel, newDraftRule, type DraftRule } from "@/lib/tester";

interface DraftRulesProps {
  drafts: DraftRule[];
  onChange: (drafts: DraftRule[]) => void;
}

// Collapsed by default. Draft rules always run first and are never saved.
export function DraftRules({ drafts, onChange }: DraftRulesProps) {
  const [open, setOpen] = useState(false);

  const update = (id: number, patch: Partial<DraftRule>) =>
    onChange(drafts.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  const remove = (id: number) => onChange(drafts.filter((d) => d.id !== id));
  const add = () => {
    if (drafts.length < MAX_DRAFTS) onChange([...drafts, newDraftRule()]);
  };

  return (
    <div className="border-t border-border pt-3">
      <button
        type="button"
        aria-expanded={open}
        className="flex w-full items-center gap-1 text-left text-sm font-medium"
        onClick={() => setOpen((v) => !v)}
      >
        {open ? <ChevronDown className="size-4" aria-hidden /> : <ChevronRight className="size-4" aria-hidden />}
        <span>Draft rules</span>
        <span className="ml-auto text-xs font-normal text-muted-foreground">{`${drafts.length} of ${MAX_DRAFTS}`}</span>
      </button>

      {open && (
        <div className="mt-3 flex flex-col gap-3">
          <ul className="flex flex-col gap-2" aria-label="Draft rules">
            {drafts.map((d, i) => {
              const n = i + 1;
              return (
                <li key={d.id} className="grid gap-2 rounded-md border border-border p-2">
                  <Input
                    aria-label={`Name ${n}`}
                    placeholder="Name"
                    value={d.name}
                    onChange={(e) => update(d.id, { name: e.target.value })}
                  />
                  <select
                    aria-label={`Kind ${n}`}
                    className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    value={d.kind}
                    onChange={(e) => update(d.id, { kind: e.target.value === "keyword" ? "keyword" : "regex" })}
                  >
                    <option value="regex">regex</option>
                    <option value="keyword">keyword</option>
                  </select>
                  <Input
                    aria-label={`Pattern ${n}`}
                    placeholder="Pattern"
                    className="font-mono"
                    value={d.pattern}
                    onChange={(e) => update(d.id, { pattern: e.target.value })}
                  />
                  <Input
                    aria-label={`Label ${n}`}
                    placeholder="LABEL"
                    className="font-mono uppercase"
                    value={d.label}
                    onChange={(e) => update(d.id, { label: coerceLabel(e.target.value) })}
                  />
                  <Button variant="ghost" size="sm" aria-label={`Remove rule ${n}`} onClick={() => remove(d.id)}>
                    <Trash2 aria-hidden />
                    Remove
                  </Button>
                </li>
              );
            })}
          </ul>

          <div className="flex items-center justify-between gap-3">
            <Button variant="outline" size="sm" onClick={add} disabled={drafts.length >= MAX_DRAFTS}>
              <Plus aria-hidden />
              Add rule
            </Button>
            <span className="text-xs text-muted-foreground">{`${drafts.length} of ${MAX_DRAFTS}`}</span>
          </div>
        </div>
      )}
    </div>
  );
}
