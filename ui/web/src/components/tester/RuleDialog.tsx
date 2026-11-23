import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { BuiltinRule } from "@/lib/api-tester";
import type { Rule } from "@/lib/types";

interface RuleDialogProps {
  rule: Rule | null;
  builtins: BuiltinRule[];
  builtinError: string | null;
  onClose: () => void;
}

// Details of one saved rule. Built-ins show the regex from GET /api/rules/builtin, matched by name.
export function RuleDialog({ rule, builtins, builtinError, onClose }: RuleDialogProps) {
  const builtin = rule?.kind === "builtin" ? builtins.find((b) => b.name === rule.pattern) : undefined;
  const pattern = rule === null ? "" : rule.kind === "builtin" ? builtin?.pattern : rule.pattern;

  return (
    <Dialog open={rule !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md gap-3 p-5">
        {rule !== null && (
          <>
            <DialogHeader>
              <DialogTitle>{rule.name}</DialogTitle>
              <DialogDescription>{rule.kind === "builtin" ? "Built-in rule" : `${rule.kind} rule`}</DialogDescription>
            </DialogHeader>

            <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted-foreground">Kind</dt>
              <dd>{rule.kind}</dd>
              <dt className="text-muted-foreground">Label</dt>
              <dd>
                <Badge variant="violet">{rule.label}</Badge>
              </dd>
              <dt className="text-muted-foreground">State</dt>
              <dd>{rule.enabled ? "enabled" : "disabled"}</dd>
            </dl>

            <div className="flex flex-col gap-1.5">
              <span className="text-xs text-muted-foreground">Pattern</span>
              {pattern !== undefined && pattern !== "" ? (
                <code className="block break-all rounded-md bg-background p-2 text-xs text-foreground">{pattern}</code>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {builtinError ?? "The pattern is not available."}
                </p>
              )}
              {builtin?.validated && (
                <p className="text-xs text-muted-foreground">Validated by checksum/date logic.</p>
              )}
            </div>

            <div className="flex justify-end">
              <a href={`/rules?rule=${rule.id}`} className="text-sm text-primary hover:underline">
                Open in Rules
              </a>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
