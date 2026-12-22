import { useState, type FormEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  BUILTIN_SAMPLES,
  loadCustomSamples,
  saveCustomSamples,
  type PlaygroundSample,
} from "@/lib/tester";

interface SamplePickerDialogProps {
  open: boolean;
  currentText: string;
  onClose: () => void;
  onSelect: (text: string) => void;
}

export function SamplePickerDialog({ open, currentText, onClose, onSelect }: SamplePickerDialogProps) {
  const [custom, setCustom] = useState<PlaygroundSample[]>(() => loadCustomSamples());
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = (sampleText: string) => {
    onSelect(sampleText);
    onClose();
  };

  const addSample = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedName = name.trim();
    const trimmedText = text.trim();
    if (!trimmedName || !trimmedText) {
      setError("Enter both a name and sample text.");
      return;
    }
    const next: PlaygroundSample[] = [
      ...custom,
      {
        id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: trimmedName,
        text,
        builtin: false,
      },
    ];
    setCustom(next);
    saveCustomSamples(next);
    setName("");
    setText("");
    setError(null);
    setShowAdd(false);
  };

  const saveCurrent = () => {
    setName("");
    setText(currentText);
    setError(null);
    setShowAdd(true);
  };

  const remove = (id: string) => {
    const next = custom.filter((s) => s.id !== id);
    setCustom(next);
    saveCustomSamples(next);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Playground samples</DialogTitle>
          <DialogDescription>
            Pick a fictional sample to test your rules, or save your own custom samples in this browser.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => { setError(null); setShowAdd((v) => !v); }}>
              <Plus className="size-4" aria-hidden />
              Add custom sample
            </Button>
            {currentText.trim() !== "" && (
              <Button type="button" variant="ghost" size="sm" onClick={saveCurrent}>
                Save current text as sample
              </Button>
            )}
          </div>

          {showAdd && (
            <form onSubmit={addSample} className="grid gap-3 rounded-lg border border-border bg-background/60 p-3">
              <div className="grid gap-1.5">
                <Label htmlFor="sample-name">Sample name</Label>
                <Input
                  id="sample-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Customer email test"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="sample-text">Sample text</Label>
                <textarea
                  id="sample-text"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  rows={4}
                  placeholder="Paste fictional test text here…"
                  className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
              {error && (
                <p role="alert" className="text-xs text-destructive">
                  {error}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={() => setShowAdd(false)}>
                  Cancel
                </Button>
                <Button type="submit" size="sm">
                  Save sample
                </Button>
              </div>
            </form>
          )}

          {custom.length > 0 && (
            <section className="grid gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-text-3">Your custom samples</h3>
              <ul className="grid gap-1.5">
                {custom.map((s) => (
                  <li key={s.id} className="flex items-start justify-between gap-2 rounded-lg border border-line bg-glass p-2.5">
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      onClick={() => pick(s.text)}
                    >
                      <span className="block truncate text-sm font-medium text-foreground">{s.name}</span>
                      <span className="block truncate font-mono text-xs text-text-3">{s.text}</span>
                    </button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-8 shrink-0 text-destructive"
                      aria-label={`Delete sample ${s.name}`}
                      onClick={() => remove(s.id)}
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="grid gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-text-3">Built-in fictional samples</h3>
            <ul className="grid gap-1.5 sm:grid-cols-2">
              {BUILTIN_SAMPLES.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => pick(s.text)}
                    className="flex h-full w-full flex-col gap-1 rounded-lg border border-line bg-glass p-3 text-left transition-colors hover:bg-accent"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-foreground">{s.name}</span>
                      <Badge variant="outline" className="shrink-0 text-[10px]">
                        Built-in
                      </Badge>
                    </div>
                    {s.description && <span className="text-xs text-text-2">{s.description}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <p className="text-xs text-text-3">
            Custom samples are stored only in this browser&apos;s <code className="font-mono">localStorage</code> — never
            sent to the server. Use fictional data only.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
