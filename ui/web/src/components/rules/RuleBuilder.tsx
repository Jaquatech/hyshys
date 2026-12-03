import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StageField } from "@/components/rules/StageField";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { createRule, testRules, updateRule } from "@/lib/api";
import { byteToCharOffsets } from "@/lib/offsets";
import {
  buildDrafts,
  coerceLabel,
  LABEL_MAX,
  LIST_MAX,
  markersPattern,
  NAME_MAX,
  PREFIX_LENGTH_MAX,
  parseWords,
  prefixPattern,
  regexFromExample,
  suggestLabel,
  unsupportedSyntax,
  WORDS_MAX,
  type BuilderInput,
  type Choice,
} from "@/lib/rulebuilder";
import type { Rule, RuleStage, TestMatch, TestResponse } from "@/lib/types";
import { cn, errorMessage } from "@/lib/utils";

type Step = 1 | 2 | 3;

const STEP_TITLES = ["What do you want to hide?", "Details", "Check it"];

const CHOICES: { id: Choice; title: string; hint: string }[] = [
  {
    id: "words",
    title: "Specific words or names",
    hint: "Exact words, one per line. Each word becomes its own keyword rule, or keep a long list as one rule.",
  },
  {
    id: "format",
    title: "A code with a fixed format, like PROJ-1234",
    hint: "Give one example and the shape of the code is built for you.",
  },
  {
    id: "markers",
    title: "Text between two markers",
    hint: "Everything from a start marker to the next end marker on the same line.",
  },
  {
    id: "prefix",
    title: "Words starting with a prefix",
    hint: "For example sk- followed by letters, digits, _ or -.",
  },
  {
    id: "advanced",
    title: "Advanced: write a regex",
    hint: "For experts. Go RE2 syntax: no lookaround and no back-references.",
  },
];

export interface RuleBuilderProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // Set when editing a custom rule. The dialog then starts at the details step.
  editing: Rule | null;
  onSaved: () => void;
}

// Guided dialog for creating or editing a rule. Each open starts from a fresh form, because the form
// unmounts when the dialog closes.
export function RuleBuilder({ open, onOpenChange, editing, onSaved }: RuleBuilderProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <BuilderForm editing={editing} onSaved={onSaved} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

interface BuilderFormProps {
  editing: Rule | null;
  onSaved: () => void;
  onClose: () => void;
}

function BuilderForm({ editing, onSaved, onClose }: BuilderFormProps) {
  const [step, setStep] = useState<Step>(editing === null ? 1 : 2);
  const [choice, setChoice] = useState<Choice>(editing?.kind === "regex" ? "advanced" : "words");
  const [words, setWords] = useState(editing?.kind === "keyword" ? editing.pattern : "");
  const [asOne, setAsOne] = useState(editing?.kind === "keyword" && editing.pattern.includes("\n"));
  const [example, setExample] = useState("");
  // Set when the user edits the generated regex. null means the generated one is used.
  const [regexOverride, setRegexOverride] = useState<string | null>(null);
  const [startMarker, setStartMarker] = useState("");
  const [endMarker, setEndMarker] = useState("");
  const [prefix, setPrefix] = useState("");
  const [minLength, setMinLength] = useState("3");
  const [pattern, setPattern] = useState(editing?.kind === "regex" ? editing.pattern : "");
  // null means "not typed yet": the name and label then follow the suggestion.
  const [nameInput, setNameInput] = useState<string | null>(editing?.name ?? null);
  const [labelInput, setLabelInput] = useState<string | null>(editing?.label ?? null);
  const [stage, setStage] = useState<RuleStage>(editing?.stage === "post" ? "post" : "pre");
  const [attempted, setAttempted] = useState(false);
  const [sample, setSample] = useState("");
  const [includeSaved, setIncludeSaved] = useState(false);
  const [result, setResult] = useState<TestResponse | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const generated = regexFromExample(example);
  const regex = regexOverride ?? generated ?? "";
  const name =
    nameInput ?? (choice === "words" && asOne ? "Deny list" : suggestName(choice, { example, startMarker, endMarker, prefix }));
  const label = labelInput ?? suggestLabel(name);

  const input: BuilderInput = {
    choice,
    editing: editing !== null,
    name,
    label,
    words,
    asOne,
    regex,
    startMarker,
    endMarker,
    prefix,
    minLength,
    pattern,
  };
  const built = buildDrafts(input);
  const drafts = built.drafts;
  const draftKey = JSON.stringify({ drafts, error: built.error, sample, includeSaved });

  // Step 3 checks the draft with the engine. Each change restarts the check after a short pause, and
  // a stale answer is ignored. While a check is pending there is no result, so Save stays disabled.
  useEffect(() => {
    if (step !== 3) return;
    setResult(null);
    setTestError(null);
    if (built.error !== null) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      testRules({ text: sample, rules: drafts, include_saved: includeSaved })
        .then((res) => {
          if (!cancelled) setResult(res);
        })
        .catch((err: unknown) => {
          if (!cancelled) setTestError(errorMessage(err));
        });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [step, draftKey]);

  const choose = (next: Choice) => {
    setChoice(next);
    setAttempted(false);
    setStep(2);
  };

  const goToCheck = () => {
    setAttempted(true);
    if (built.error !== null) return;
    if (sample === "") {
      const prefill = choice === "format" ? example.trim() : choice === "words" ? (drafts[0]?.pattern ?? "") : "";
      setSample(prefill);
    }
    setStep(3);
  };

  const canSave = step === 3 && result !== null && result.errors.length === 0 && built.error === null && !saving;

  // Keys of the drafts already created in this dialog. A retry after a partial failure skips them, so
  // no rule is created twice.
  const savedKeys = useRef(new Set<string>());

  const save = async () => {
    setSaving(true);
    setSaveError(null);
    // Drafts still to create. Counted before the loop, so the total in an error message covers all attempts.
    const pending = editing === null ? drafts.filter((d) => !savedKeys.current.has(draftKeyOf(d))) : [];
    const total = savedKeys.current.size + pending.length;
    try {
      if (editing !== null) {
        const draft = drafts[0];
        if (draft === undefined) return;
        await updateRule(editing.id, { name: draft.name, pattern: draft.pattern, label: draft.label, stage });
      } else {
        for (const draft of pending) {
          await createRule({
            name: draft.name,
            kind: draft.kind,
            pattern: draft.pattern,
            label: draft.label,
            enabled: true,
            stage,
          });
          savedKeys.current.add(draftKeyOf(draft));
        }
      }
      onSaved();
      onClose();
    } catch (err) {
      const message = errorMessage(err);
      // An edit never adds to savedKeys, so a failed edit shows the plain message.
      const count = savedKeys.current.size;
      setSaveError(count > 0 ? `Saved ${count} of ${total} rules. ${message}` : message);
      if (count > 0) onSaved();
    } finally {
      setSaving(false);
    }
  };

  // Shown on the details step: after Next, or straight away for an advanced regex the engine cannot use.
  const detailsError = attempted ? built.error : choice === "advanced" ? unsupportedSyntax(pattern.trim()) : null;
  const showNameField = choice !== "words" || editing !== null || asOne;
  const chosen = CHOICES.find((c) => c.id === choice);

  return (
    <>
      <DialogHeader>
        <DialogTitle>{editing === null ? "New rule" : "Edit rule"}</DialogTitle>
        <DialogDescription>{`Step ${step} of 3: ${STEP_TITLES[step - 1]}`}</DialogDescription>
      </DialogHeader>

      {step === 1 && (
        <div className="grid gap-2">
          {CHOICES.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => choose(c.id)}
              className="grid gap-0.5 rounded-md border border-border bg-background p-4 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="font-medium">{c.title}</span>
              <span className="text-sm text-muted-foreground">{c.hint}</span>
            </button>
          ))}
        </div>
      )}

      {step === 2 && (
        <div className="grid gap-4">
          <h3 className="text-sm font-semibold text-muted-foreground">{chosen?.title}</h3>

          {choice === "words" && (
            <Field
              id="rb-words"
              label="Words or names, one per line"
              hint={`${parseWords(words, asOne).words.length} of ${asOne ? LIST_MAX : WORDS_MAX}. Matches in any case, as whole words.`}
            >
              <Textarea
                id="rb-words"
                rows={6}
                value={words}
                placeholder={"Acme\nProject Falcon"}
                onChange={(e) => setWords(e.target.value)}
              />
            </Field>
          )}
          {choice === "words" && (
            <div className="flex items-start gap-2">
              <input
                id="rb-as-one"
                type="checkbox"
                className="mt-1"
                checked={asOne}
                onChange={(e) => setAsOne(e.target.checked)}
              />
              <Label htmlFor="rb-as-one" className="grid gap-0.5 font-normal">
                <span>Keep as one rule (for a long list, such as customer names)</span>
                <span className="text-xs text-muted-foreground">
                  All lines go into a single rule, up to {LIST_MAX} lines.
                </span>
              </Label>
            </div>
          )}

          {choice === "format" && (
            <>
              <Field id="rb-example" label="Example" hint="Letters match any case. Digits match any digit.">
                <Input
                  id="rb-example"
                  value={example}
                  placeholder="PROJ-1234"
                  onChange={(e) => {
                    setExample(e.target.value);
                    setRegexOverride(null);
                  }}
                />
              </Field>
              <div className="grid gap-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">Pattern</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={regexOverride === null && generated === null}
                    onClick={() => setRegexOverride(regexOverride === null ? regex : null)}
                  >
                    {regexOverride === null ? "Edit regex" : "Use generated"}
                  </Button>
                </div>
                {regexOverride === null ? (
                  <code className="block break-all rounded-md border border-border bg-background px-3 py-2 font-mono text-sm">
                    {regex || "—"}
                  </code>
                ) : (
                  <Input
                    aria-label="Regular expression"
                    className="font-mono"
                    value={regexOverride}
                    onChange={(e) => setRegexOverride(e.target.value)}
                  />
                )}
              </div>
            </>
          )}

          {choice === "markers" && (
            <>
              <Field id="rb-start" label="Start marker" hint="Matched exactly, spaces included.">
                <Input id="rb-start" value={startMarker} onChange={(e) => setStartMarker(e.target.value)} />
              </Field>
              <Field id="rb-end" label="End marker" hint="The first end marker after the start marker on the same line.">
                <Input id="rb-end" value={endMarker} onChange={(e) => setEndMarker(e.target.value)} />
              </Field>
              <PatternLine value={markersPattern(startMarker, endMarker)} />
            </>
          )}

          {choice === "prefix" && (
            <>
              <Field id="rb-prefix" label="Prefix" hint="Matched exactly. A word boundary is added when it starts with a letter or digit.">
                <Input id="rb-prefix" value={prefix} onChange={(e) => setPrefix(e.target.value)} />
              </Field>
              <Field id="rb-min" label="Minimum characters after the prefix">
                <Input
                  id="rb-min"
                  type="number"
                  min={1}
                  max={PREFIX_LENGTH_MAX}
                  value={minLength}
                  onChange={(e) => setMinLength(e.target.value)}
                />
              </Field>
              <PatternLine value={prefixPattern(prefix, Number(minLength.trim()))} />
            </>
          )}

          {choice === "advanced" && (
            <Field
              id="rb-pattern"
              label="Regular expression"
              hint="Go RE2 syntax. Lookahead, lookbehind, named groups and back-references are not supported."
            >
              <Input
                id="rb-pattern"
                className="font-mono"
                value={pattern}
                placeholder="ID-[0-9]{6}"
                onChange={(e) => setPattern(e.target.value)}
              />
            </Field>
          )}

          {showNameField && (
            <Field id="rb-name" label="Rule name" hint={`Up to ${NAME_MAX} characters.`}>
              <Input id="rb-name" value={name} onChange={(e) => setNameInput(e.target.value)} />
            </Field>
          )}
          <LabelField id="rb-label" value={label} onChange={setLabelInput} />
          <StageField idPrefix="rb-stage" value={stage} onChange={setStage} />

          {detailsError !== null && (
            <p role="alert" className="text-sm text-destructive">
              {detailsError}
            </p>
          )}

          <DialogFooter>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            {editing === null && (
              <Button variant="outline" onClick={() => setStep(1)}>
                Back
              </Button>
            )}
            <Button onClick={goToCheck}>Next</Button>
          </DialogFooter>
        </div>
      )}

      {step === 3 && (
        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="rb-sample">Sample text</Label>
            <Textarea
              id="rb-sample"
              rows={4}
              value={sample}
              placeholder="Paste text that should be hidden"
              onChange={(e) => setSample(e.target.value)}
            />
          </div>
          <div className="flex items-center gap-2">
            <Switch id="rb-saved" checked={includeSaved} onCheckedChange={setIncludeSaved} />
            <Label htmlFor="rb-saved">Include saved rules</Label>
          </div>

          {built.error !== null ? (
            <p role="alert" className="text-sm text-destructive">
              {built.error}
            </p>
          ) : testError !== null ? (
            <p role="alert" className="text-sm text-destructive">
              {testError}
            </p>
          ) : result === null ? (
            <p className="text-sm text-muted-foreground">Checking…</p>
          ) : (
            <ResultView text={sample} result={result} />
          )}

          {saveError !== null && (
            <p role="alert" className="text-sm text-destructive">
              {saveError}
            </p>
          )}

          <DialogFooter>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="outline" onClick={() => setStep(2)} disabled={saving}>
              Back
            </Button>
            <Button onClick={() => void save()} disabled={!canSave}>
              {drafts.length > 1 ? "Save rules" : "Save rule"}
            </Button>
          </DialogFooter>
        </div>
      )}
    </>
  );
}

// Identifies a draft across save attempts: the same draft has the same kind, name, pattern and label.
function draftKeyOf(draft: { kind: string; name: string; pattern: string; label: string }): string {
  return JSON.stringify([draft.kind, draft.name, draft.pattern, draft.label]);
}

// The name offered while the user has not typed one.
function suggestName(
  choice: Choice,
  values: { example: string; startMarker: string; endMarker: string; prefix: string },
): string {
  switch (choice) {
    case "format":
      return values.example.trim();
    case "markers":
      return values.startMarker.trim() && values.endMarker.trim()
        ? `${values.startMarker.trim()} … ${values.endMarker.trim()}`
        : "";
    case "prefix":
      return values.prefix.trim() ? `${values.prefix.trim()}…` : "";
    case "advanced":
      return "Custom regex";
    case "words":
      return "";
  }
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

function LabelField({ id, value, onChange }: { id: string; value: string; onChange: (label: string) => void }) {
  return (
    <Field
      id={id}
      label="Label"
      hint={`Uppercase letters, digits and _ (up to ${LABEL_MAX}). The output shows it as ${"<LABEL_1>"}.`}
    >
      <Input id={id} className="font-mono" value={value} onChange={(e) => onChange(coerceLabel(e.target.value))} />
    </Field>
  );
}

function PatternLine({ value }: { value: string | null }) {
  return (
    <div className="grid gap-1.5">
      <span className="text-sm font-medium">Pattern</span>
      <code className="block break-all rounded-md border border-border bg-background px-3 py-2 font-mono text-sm">
        {value ?? "—"}
      </code>
    </div>
  );
}

function ResultView({ text, result }: { text: string; result: TestResponse }) {
  return (
    <div className="grid gap-3">
      {result.errors.length > 0 && (
        <div role="alert" className="grid gap-1 text-sm text-destructive">
          {result.errors.map((message, i) => (
            <p key={i}>{message}</p>
          ))}
        </div>
      )}
      <p className="text-sm text-muted-foreground">
        {result.matches.length === 1 ? "1 match" : `${result.matches.length} matches`}
      </p>
      <Highlighted text={text} matches={result.matches} />
      <div className="grid gap-1.5">
        <span className="text-sm font-medium">Cleaned text</span>
        <pre className="whitespace-pre-wrap break-words rounded-md border border-border bg-background p-3 font-mono text-sm">
          {result.cleaned}
        </pre>
      </div>
    </div>
  );
}

// The sample text with each match marked. Engine offsets are UTF-8 bytes; they are converted first.
export function Highlighted({ text, matches }: { text: string; matches: TestMatch[] }) {
  const spans = byteToCharOffsets(text, matches).sort((a, b) => a.start - b.start);
  const parts: ReactNode[] = [];
  let pos = 0;
  spans.forEach((m, i) => {
    if (m.start < pos || m.end <= m.start) return;
    parts.push(text.slice(pos, m.start));
    parts.push(
      <mark key={i} title={m.label} className={cn(`hl-${i % 6}`, "rounded px-0.5 text-foreground")}>
        {text.slice(m.start, m.end)}
      </mark>,
    );
    pos = m.end;
  });
  parts.push(text.slice(pos));
  return (
    <p className="whitespace-pre-wrap break-words rounded-md border border-border bg-background p-3 font-mono text-sm">
      {parts}
    </p>
  );
}
