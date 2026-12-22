import { useState } from "react";
import { Copy, Power, PowerOff } from "lucide-react";
import { useCanWrite } from "@/components/auth/auth-context";
import {
  builtinDescription,
  findBuiltin,
  isPackRule,
  PACK_OFF_TEXT,
  ruleName,
  SAME_AS_BUILTIN_TEXT,
  sameAsBuiltin,
} from "@/components/rules/rule-inbox";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import type { BuiltinRule } from "@/lib/api-rules";
import type { Rule, RuleCreate } from "@/lib/types";
import { errorMessage } from "@/lib/utils";

interface BuiltinRuleEditorProps {
  // A built-in row: kind builtin.
  rule: Rule;
  // Every rule, to tell a pack rule that has the name of a built-in rule.
  allRules: Rule[];
  // The pack id of this built-in rule's twin (country-fi), else null.
  twinPack?: string | null;
  // Names of non-default rule sets that include this rule.
  usedBySets?: string[];
  // null while the list is loading.
  builtins: BuiltinRule[] | null;
  builtinsError: string | null;
  onToggle: (rule: Rule, enabled: boolean) => void;
  onDuplicate: (base: string, body: Omit<RuleCreate, "name">, note: string | null) => Promise<void>;
}

// Read-only view of a built-in detector. Only the enabled state can change; a copy can be made as a custom rule.
export function BuiltinRuleEditor({
  rule,
  allRules,
  twinPack = null,
  usedBySets = [],
  builtins,
  builtinsError,
  onToggle,
  onDuplicate,
}: BuiltinRuleEditorProps) {
  const canWrite = useCanWrite();
  const [copying, setCopying] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const pack = isPackRule(rule);
  const retired = rule.retired === true;
  // A pack rule has no entry in /rules/builtin and no custom copy.
  const info = builtins === null || pack ? null : findBuiltin(rule, builtins);

  const copy = async () => {
    if (info === null) return;
    setCopying(true);
    setCopyError(null);
    try {
      // A copy is a plain regex: the checksum or date check of the built-in does not come with it.
      await onDuplicate(
        rule.name,
        { kind: "regex", pattern: info.pattern, label: rule.label, enabled: true },
        info.validated ? "Copy has no checksum validation" : null,
      );
    } catch (err) {
      setCopyError(`Could not duplicate: ${errorMessage(err)}`);
    } finally {
      setCopying(false);
    }
  };

  return (
    <div className="grid min-w-0 gap-5">
      <div className="grid gap-1">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {pack
            ? `Pack rule · ${rule.pack}${rule.country ? ` · ${rule.country}` : ""}`
            : twinPack !== null
              ? `Detector · ${twinPack}`
              : "Built-in detector"}
        </p>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold">{ruleName(rule)}</h2>
            <code className="font-mono text-xs text-muted-foreground">{rule.label}</code>
          </div>
          <div className="flex items-center gap-2 text-sm">
            {canWrite && (
              <Switch
                aria-label={`Enabled: ${ruleName(rule)}`}
                checked={rule.enabled}
                disabled={retired}
                onCheckedChange={(checked) => onToggle(rule, checked)}
              />
            )}
            <span className="text-muted-foreground">{retired ? "Retired" : rule.enabled ? "Enabled" : "Disabled"}</span>
          </div>
        </div>
        {!retired && !rule.enabled && usedBySets.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Badge variant="warning">
              Active in {usedBySets.length} {usedBySets.length === 1 ? "set" : "sets"} (off in default)
            </Badge>
            <span className="text-xs text-muted-foreground">
              Used by: {usedBySets.join(", ")}
            </span>
          </div>
        )}
        {pack && rule.title && <p className="text-sm text-muted-foreground">{rule.title}</p>}
        {pack && (
          <p className="text-xs text-muted-foreground">
            Spec ID <code className="font-mono">{rule.name}</code>
          </p>
        )}
      </div>

      {pack ? (
        <div className="grid gap-1 text-sm">
          {sameAsBuiltin(rule, allRules) && <p>{SAME_AS_BUILTIN_TEXT}</p>}
          <p>
            {retired
              ? "Retired: this identifier is no longer in any pack. It is never used and cannot be switched on."
              : `Detector from the ${rule.pack} pack${rule.country ? ` for ${rule.country}` : ""}.`}
          </p>
          {!retired && !rule.enabled && <p className="text-muted-foreground">{PACK_OFF_TEXT}</p>}
        </div>
      ) : (
        <p className="text-sm">{builtinDescription(rule.pattern)}</p>
      )}
      <p className="text-sm">Stage: {rule.stage === "post" ? "Post" : "Pre"} (set by the detector)</p>
      {info !== null && (
        <p className="text-sm text-muted-foreground">
          {info.validated ? "Uses checksum or date validation." : "No checksum or date validation."}
        </p>
      )}

      {!pack && (
        <div className="grid gap-1.5">
          <span className="text-sm font-medium">Pattern</span>
          {builtinsError !== null ? (
            <p className="text-sm text-muted-foreground">Pattern unavailable (proxy not running)</p>
          ) : builtins === null ? (
            <p className="text-sm text-muted-foreground">Loading pattern…</p>
          ) : info === null ? (
            <p className="text-sm text-muted-foreground">Pattern unavailable</p>
          ) : (
            <code className="block overflow-x-auto whitespace-pre rounded-md border border-border bg-background px-3 py-2 font-mono text-sm">
              {info.pattern}
            </code>
          )}
        </div>
      )}

      {copyError !== null && (
        <p role="alert" className="text-sm text-destructive">
          {copyError}
        </p>
      )}
      {/* Icon buttons: the name is in aria-label and title, so the row never overflows the panel. */}
      {canWrite && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="icon"
            aria-label={rule.enabled ? "Disable" : "Enable"}
            title={rule.enabled ? "Disable" : "Enable"}
            disabled={retired}
            onClick={() => onToggle(rule, !rule.enabled)}
          >
            {rule.enabled ? <PowerOff /> : <Power />}
          </Button>
          {!pack && (
            <Button
              size="icon"
              aria-label="Duplicate as custom rule"
              title="Duplicate as custom rule"
              onClick={() => void copy()}
              disabled={info === null || copying}
            >
              <Copy />
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
