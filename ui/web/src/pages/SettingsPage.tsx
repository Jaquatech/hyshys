import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PageHeader } from "@/components/ui/page-header";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  applyImport,
  CONFIG_APPLIED_EVENT,
  exportConfig,
  MAX_IMPORT_BYTES,
  previewImport,
  readFileText,
  type ChangeKind,
  type ConfigChange,
  type ImportResult,
} from "@/lib/api-config";
import { errorMessage } from "@/lib/utils";

const PURPOSE = "Move the customized configuration between environments.";

const KIND_LABEL: Record<ChangeKind, string> = { added: "Added", changed: "Changed", removed: "Removed" };
const KIND_CLASS: Record<ChangeKind, string> = {
  added: "text-[var(--safe)]",
  changed: "text-[var(--sky)]",
  removed: "text-destructive",
};

function summaryLine(result: ImportResult): string {
  const total = (key: "added" | "changed" | "removed") =>
    Object.values(result.summary).reduce((n, s) => n + s[key], 0);
  return `Import applied: ${total("added")} added, ${total("changed")} changed, ${total("removed")} removed.`;
}

function Changes({ section, changes }: { section: string; changes: ConfigChange[] }) {
  return (
    <details className="rounded-md border border-[var(--line)] px-3 py-2 text-sm">
      <summary className="cursor-pointer">
        <span className="font-medium">{section}</span> · Show changes ({changes.length})
      </summary>
      <ul className="mt-2 grid gap-1">
        {changes.map((c, i) => (
          <li key={i} className="flex flex-wrap gap-2">
            <span className={`w-16 shrink-0 text-xs font-semibold uppercase ${KIND_CLASS[c.kind]}`}>
              {KIND_LABEL[c.kind]}
            </span>
            <span className="font-medium">{c.item}</span>
            {c.detail !== "" && <span className="text-muted-foreground">{c.detail}</span>}
          </li>
        ))}
      </ul>
    </details>
  );
}

// Settings: export the customized configuration and import a file (admin API /api/config/*, cfg01).
export function SettingsPage() {
  const fileInput = useRef<HTMLInputElement>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsed, setParsed] = useState<unknown>(undefined);
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  function resetImport() {
    setPreview(null);
    setParsed(undefined);
    setFileName(null);
    setImportError(null);
    if (fileInput.current) fileInput.current.value = "";
  }

  async function onExport() {
    setExporting(true);
    setExportError(null);
    try {
      const { blob, filename } = await exportConfig();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setExportError(errorMessage(err));
    } finally {
      setExporting(false);
    }
  }

  async function onUpload() {
    setDone(null);
    setImportError(null);
    setPreview(null);
    const file = fileInput.current?.files?.[0];
    if (!file) {
      setImportError("Choose a file first.");
      return;
    }
    if (file.size > MAX_IMPORT_BYTES) {
      setImportError("The file is larger than 5 MB.");
      return;
    }
    setBusy(true);
    try {
      let content: unknown;
      try {
        content = JSON.parse(await readFileText(file));
      } catch {
        setImportError("This is not a JSON file.");
        return;
      }
      setPreview(await previewImport(content));
      setParsed(content);
    } catch (err) {
      setImportError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function onApply() {
    setBusy(true);
    setImportError(null);
    try {
      const result = await applyImport(parsed);
      setConfirmOpen(false);
      setDone(summaryLine(result));
      resetImport();
      window.dispatchEvent(new Event(CONFIG_APPLIED_EVENT));
    } catch (err) {
      setConfirmOpen(false);
      setImportError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const sections = preview ? Object.keys(preview.summary) : [];

  return (
    <div className="grid gap-4">
      <PageHeader title="Settings" purpose={PURPOSE} />

      <Card className="max-w-3xl">
        <CardContent className="grid gap-3 pt-6">
          <h2 className="text-base font-semibold">Export configuration</h2>
          <p className="text-sm text-muted-foreground">
            Downloads one .json file with your rules, rule sets, client assignments, upstreams, model routes, Relay
            routes, settings and Test lab cases. API keys, client keys, users, passwords, tokens and traffic are never
            exported.
          </p>
          {exportError !== null && (
            <p role="alert" className="text-sm text-destructive">
              Export failed: {exportError}
            </p>
          )}
          <div>
            <Button onClick={() => void onExport()} disabled={exporting}>
              Export configuration
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="max-w-3xl">
        <CardContent className="grid gap-3 pt-6">
          <h2 className="text-base font-semibold">Import configuration</h2>
          <p className="text-sm text-muted-foreground">
            Upload a file exported from HysHys to see what would change. Nothing is saved until you apply it. Every
            section in the file replaces the same section here; sections not in the file are left as they are. Client
            keys and users are not part of a file, so create them again after the import.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInput}
              type="file"
              accept=".json,application/json"
              aria-label="Configuration file"
              className="text-sm"
              onChange={(e) => {
                setFileName(e.target.files?.[0]?.name ?? null);
                setPreview(null);
                setParsed(undefined);
                setImportError(null);
                setDone(null);
              }}
            />
            <Button variant="outline" onClick={() => void onUpload()} disabled={busy || fileName === null}>
              Upload and preview
            </Button>
          </div>

          {importError !== null && (
            <p role="alert" className="text-sm text-destructive">
              {importError}
            </p>
          )}
          {done !== null && (
            <p role="status" className="text-sm text-[var(--safe)]">
              {done}
            </p>
          )}

          {preview !== null && (
            <div className="grid gap-3">
              <Table aria-label="Import preview">
                <TableHeader>
                  <TableRow>
                    <TableHead>Section</TableHead>
                    <TableHead>Added</TableHead>
                    <TableHead>Changed</TableHead>
                    <TableHead>Removed</TableHead>
                    <TableHead>Unchanged</TableHead>
                    <TableHead>Skipped</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sections.map((name) => {
                    const s = preview.summary[name];
                    return (
                      <TableRow key={name}>
                        <TableCell className="font-medium">{name}</TableCell>
                        <TableCell>{s.added}</TableCell>
                        <TableCell>{s.changed}</TableCell>
                        <TableCell>{s.removed}</TableCell>
                        <TableCell>{s.unchanged}</TableCell>
                        <TableCell>{s.skipped}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>

              {sections.map((name) => {
                const changes = preview.changes.filter((c) => c.section === name);
                return changes.length > 0 ? <Changes key={name} section={name} changes={changes} /> : null;
              })}

              {preview.warnings.length > 0 && (
                <div role="note" className="rounded-md border border-[var(--warn)] px-3 py-2 text-sm">
                  <p className="font-medium">Warnings</p>
                  <ul className="list-disc pl-5">
                    {preview.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          <div className="flex gap-2">
            <Button onClick={() => setConfirmOpen(true)} disabled={preview === null || busy}>
              Apply import
            </Button>
            <Button variant="outline" onClick={resetImport} disabled={busy}>
              Cancel
            </Button>
          </div>
        </CardContent>
      </Card>

      <Dialog
        open={confirmOpen}
        onOpenChange={(next) => {
          if (!next && !busy) setConfirmOpen(false);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Apply this import?</DialogTitle>
            <DialogDescription>
              {sections.length > 0
                ? `This replaces these sections with the file's content: ${sections.join(", ")}.`
                : "This replaces the sections in the file."}{" "}
              Items of those sections that are not in the file are removed. Sections not in the file stay as they are.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)} disabled={busy}>
              Back
            </Button>
            <Button onClick={() => void onApply()} disabled={busy}>
              Replace now
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
