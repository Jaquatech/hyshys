import { Pencil, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Rule, RuleKind } from "@/lib/types";

const KIND_VARIANT = {
  builtin: "outline",
  regex: "violet",
  keyword: "default",
} as const satisfies Record<RuleKind, "outline" | "violet" | "default">;

interface RulesTableProps {
  rules: Rule[];
  onToggle: (rule: Rule, enabled: boolean) => void;
  onEdit: (rule: Rule) => void;
  onDelete: (rule: Rule) => void;
}

// One row per rule, in the order the caller gives. Only custom rules can be edited or deleted.
export function RulesTable({ rules, onToggle, onEdit, onDelete }: RulesTableProps) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-24">Enabled</TableHead>
          <TableHead>Name</TableHead>
          <TableHead>Kind</TableHead>
          <TableHead>Label</TableHead>
          <TableHead>Pattern</TableHead>
          <TableHead className="w-24">
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rules.map((rule) => {
          const custom = rule.kind !== "builtin";
          return (
            <TableRow key={rule.id}>
              <TableCell>
                <Switch
                  checked={rule.enabled}
                  onCheckedChange={(checked) => onToggle(rule, checked)}
                  aria-label={`Enabled: ${rule.name}`}
                />
              </TableCell>
              <TableCell className="font-medium">{rule.name}</TableCell>
              <TableCell>
                <Badge variant={KIND_VARIANT[rule.kind]}>{rule.kind}</Badge>
              </TableCell>
              <TableCell>
                <code className="font-mono text-xs">{rule.label}</code>
              </TableCell>
              <TableCell className="max-w-xs">
                {custom ? (
                  <code className="block truncate font-mono text-xs" title={rule.pattern}>
                    {rule.pattern}
                  </code>
                ) : (
                  <span className="text-muted-foreground">built-in detector</span>
                )}
              </TableCell>
              <TableCell>
                {custom && (
                  <div className="flex justify-end gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Edit ${rule.name}`}
                      onClick={() => onEdit(rule)}
                    >
                      <Pencil />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Delete ${rule.name}`}
                      onClick={() => onDelete(rule)}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                )}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
