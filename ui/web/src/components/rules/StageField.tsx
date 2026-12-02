import { Label } from "@/components/ui/label";
import type { RuleStage } from "@/lib/types";

export const STAGE_HELP = "Post rules run after the pre rules and see what they found. Pre rules always win overlaps.";

interface StageFieldProps {
  idPrefix: string;
  value: RuleStage;
  onChange: (stage: RuleStage) => void;
  readOnly?: boolean;
}

// Pre (default) or Post, with one line of help. Used by the custom rule editor and the rule builder.
export function StageField({ idPrefix, value, onChange, readOnly = false }: StageFieldProps) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={idPrefix}>Stage</Label>
      <select
        id={idPrefix}
        className="h-9 w-full rounded-md border border-border bg-background px-3 text-sm"
        value={value}
        disabled={readOnly}
        onChange={(e) => onChange(e.target.value === "post" ? "post" : "pre")}
      >
        <option value="pre">Pre</option>
        <option value="post">Post</option>
      </select>
      <p className="text-xs text-muted-foreground">{STAGE_HELP}</p>
    </div>
  );
}
