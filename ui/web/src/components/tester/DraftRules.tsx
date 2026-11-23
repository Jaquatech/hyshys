import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { coerceLabel, MAX_DRAFT_RULES, newDraftRule, type DraftRule } from "@/lib/tester";

interface DraftRulesProps {
  drafts: DraftRule[];
  onChange: (drafts: DraftRule[]) => void;
  includeSaved: boolean;
  onIncludeSavedChange: (value: boolean) => void;
}

// Editable draft rules for "Try a rule". They are sent with the text and never saved.
export function DraftRules({ drafts, onChange, includeSaved, onIncludeSavedChange }: DraftRulesProps) {
  const update = (id: number, patch: Partial<DraftRule>) =>
    onChange(drafts.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  const remove = (id: number) => onChange(drafts.filter((d) => d.id !== id));
  const add = () => {
    if (drafts.length < MAX_DRAFT_RULES) onChange([...drafts, newDraftRule()]);
  };

  return (
    <div className="flex flex-col gap-4">
      <ul className="flex flex-col gap-3" aria-label="Draft rules">
        {drafts.map((d, i) => {
          const n = i + 1;
          return (
            <li key={d.id} className="grid gap-2 rounded-md border border-border bg-background p-3 sm:grid-cols-2">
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
                className="font-mono sm:col-span-2"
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
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Remove rule ${n}`}
                onClick={() => remove(d.id)}
              >
                <Trash2 aria-hidden />
                Remove
              </Button>
            </li>
          );
        })}
      </ul>

      <div className="flex items-center justify-between gap-3">
        <Button variant="outline" size="sm" onClick={add} disabled={drafts.length >= MAX_DRAFT_RULES}>
          <Plus aria-hidden />
          Add rule
        </Button>
        <span className="text-xs text-muted-foreground">
          {drafts.length} of {MAX_DRAFT_RULES}
        </span>
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-border pt-4">
        <Label htmlFor="include-saved">Also run saved rules</Label>
        <Switch id="include-saved" checked={includeSaved} onCheckedChange={onIncludeSavedChange} />
      </div>
    </div>
  );
}
