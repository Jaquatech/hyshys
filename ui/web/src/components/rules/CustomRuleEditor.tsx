import { useEffect, useState, type ReactNode } from "react";
import { Copy, Save, Trash2 } from "lucide-react";
import { useCanWrite } from "@/components/auth/auth-context";
import { QuickTest } from "@/components/rules/QuickTest";
import { ruleProblem } from "@/components/rules/rule-inbox";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StageField } from "@/components/rules/StageField";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { updateRule } from "@/lib/api";
import { coerceLabel, LABEL_MAX } from "@/lib/rulebuilder";
import type { Rule, RuleCreate, RuleStage, RuleUpdate } from "@/lib/types";
import { errorMessage } from "@/lib/utils";

interface CustomRuleEditorProps {
  // A custom rule: kind regex or keyword.
  rule: Rule;
  onDirtyChange: (dirty: boolean) => void;
  onChanged: (rule: Rule) => void;
  onRequestDelete: (rule: Rule) => void;
  onDuplicate: (base: string, body: Omit<RuleCreate, "name">, note: string | null) => Promise<void>;
}

// The form for a custom rule. It is keyed by the rule id by the parent, so each rule starts with a fresh form.
export function CustomRuleEditor({
  rule,
  onDirtyChange,
  onChanged,
  onRequestDelete,
  onDuplicate,
}: CustomRuleEditorProps) {
  const canWrite = useCanWrite();
  const kind = rule.kind === "keyword" ? "keyword" : "regex";
  const [name, setName] = useState(rule.name);
  const [label, setLabel] = useState(rule.label);
  const [pattern, setPattern] = useState(rule.pattern);
  const [enabled, setEnabled] = useState(rule.enabled);
  const savedStage: RuleStage = rule.stage === "post" ? "post" : "pre";
  const [stage, setStage] = useState<RuleStage>(savedStage);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  // The switch in the list can change `enabled` while this form is open. The form follows the saved value.
  useEffect(() => {
    setEnabled(rule.enabled);
  }, [rule.enabled]);

  const trimmedName = name.trim();
  const trimmedPattern = pattern.trim();
  const dirty =
    trimmedName !== rule.name || label !== rule.label || trimmedPattern !== rule.pattern || enabled !== rule.enabled || stage !== savedStage;

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  // Leaving the form (the parent switches rule or closes the dialog) clears its dirty flag.
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  const problem = ruleProblem({ name, kind, pattern, label });
  const draftReady = problem === null;
  const canSave = dirty && draftReady && !saving;

  // Sends only the fields that changed.
  const save = async () => {
    const patch: RuleUpdate = {};
    if (trimmedName !== rule.name) patch.name = trimmedName;
    if (label !== rule.label) patch.label = label;
    if (trimmedPattern !== rule.pattern) patch.pattern = trimmedPattern;
    if (enabled !== rule.enabled) patch.enabled = enabled;
    if (stage !== savedStage) patch.stage = stage;
    setSaving(true);
    setSaveError(null);
    try {
      await updateRule(rule.id, patch);
      onChanged({ ...rule, ...patch });
    } catch (err) {
      setSaveError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  // Copies the saved rule (not the form), so the copy matches what the list shows.
  const copy = async () => {
    setCopying(true);
    setCopyError(null);
    try {
      await onDuplicate(rule.name, { kind, pattern: rule.pattern, label: rule.label, enabled: true, stage: savedStage }, null);
    } catch (err) {
      setCopyError(`Could not duplicate: ${errorMessage(err)}`);
    } finally {
      setCopying(false);
    }
  };

  const patternId = `rule-pattern-${rule.id}`;

  return (
    <div className="grid min-w-0 gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-semibold">{rule.name}</h2>
          <Badge variant={kind === "keyword" ? "default" : "violet"}>{kind}</Badge>
        </div>
        {dirty && <span className="text-xs font-medium text-warning">Unsaved changes</span>}
      </div>

      <div className="grid gap-4">
        <Field id={`rule-name-${rule.id}`} label="Name">
          <Input id={`rule-name-${rule.id}`} value={name} readOnly={!canWrite} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field
          id={`rule-label-${rule.id}`}
          label="Label"
          hint={`Uppercase letters, digits and _ (up to ${LABEL_MAX}). The output shows it as <LABEL_1>.`}
        >
          <Input
            id={`rule-label-${rule.id}`}
            className="font-mono"
            value={label}
            readOnly={!canWrite}
            onChange={(e) => setLabel(coerceLabel(e.target.value))}
          />
        </Field>
        <Field
          id={patternId}
          label={kind === "keyword" ? "Words or phrases, one per line" : "Pattern"}
          hint={
            kind === "keyword"
              ? "Matched as written, in any case, as whole words."
              : "Go RE2 syntax. Lookahead, lookbehind and back-references are not supported."
          }
        >
          {kind === "keyword" ? (
            <Textarea
              id={patternId}
              className="font-mono"
              rows={Math.min(12, Math.max(2, pattern.split("\n").length))}
              value={pattern}
              readOnly={!canWrite}
              placeholder="word or phrase"
              onChange={(e) => setPattern(e.target.value)}
            />
          ) : (
            <Input
              id={patternId}
              className="font-mono"
              value={pattern}
              readOnly={!canWrite}
              placeholder="ID-[0-9]{6}"
              onChange={(e) => setPattern(e.target.value)}
            />
          )}
        </Field>
        <StageField idPrefix={`rule-stage-${rule.id}`} value={stage} onChange={setStage} readOnly={!canWrite} />
        {canWrite ? (
          <div className="flex items-center gap-2">
            <Switch id={`rule-enabled-${rule.id}`} checked={enabled} onCheckedChange={setEnabled} />
            <Label htmlFor={`rule-enabled-${rule.id}`}>Enabled</Label>
          </div>
        ) : (
          <p className="text-sm text-text-2">{enabled ? "Enabled" : "Disabled"}</p>
        )}
      </div>

      {problem !== null && <p className="text-sm text-destructive">{problem}</p>}
      {saveError !== null && (
        <p role="alert" className="text-sm text-destructive">
          Could not save: {saveError}
        </p>
      )}
      {copyError !== null && (
        <p role="alert" className="text-sm text-destructive">
          {copyError}
        </p>
      )}

      {/* Icon buttons: the name is in aria-label and title, so the row never overflows the panel. */}
      {canWrite && (
        <div className="flex flex-wrap gap-2">
          <Button size="icon" aria-label="Save" title="Save" onClick={() => void save()} disabled={!canSave}>
            <Save />
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label="Duplicate"
            title={dirty ? "Save or discard your changes first" : "Duplicate"}
            onClick={() => void copy()}
            disabled={dirty || copying}
          >
            <Copy />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Delete"
            title="Delete"
            className="text-destructive"
            onClick={() => onRequestDelete(rule)}
          >
            <Trash2 />
          </Button>
        </div>
      )}

      {canWrite && (
        <QuickTest
          draft={{ name: trimmedName || rule.name, kind, pattern: trimmedPattern, label }}
          ready={draftReady}
        />
      )}
    </div>
  );
}

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint !== undefined && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
