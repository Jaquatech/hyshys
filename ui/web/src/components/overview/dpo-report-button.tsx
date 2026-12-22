import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { downloadDpoReport, type DpoReportFormat } from "@/lib/api-reports";
import { errorMessage } from "@/lib/utils";

const FORMAT_OPTIONS: { format: DpoReportFormat; label: string }[] = [
  { format: "md", label: "Markdown (.md) — for record of processing" },
  { format: "csv", label: "CSV (.csv)" },
  { format: "json", label: "JSON (.json)" },
];

export function DpoReportButton({ hours }: { hours: number }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const pick = async (format: DpoReportFormat) => {
    setOpen(false);
    setBusy(true);
    setError(null);
    try {
      await downloadDpoReport(format, hours);
    } catch (err: unknown) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={ref} className="relative flex flex-col items-end">
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Download className="size-4" aria-hidden />
        {busy ? "Preparing…" : "DPO report"}
      </Button>
      {open && (
        <div
          role="menu"
          aria-label="Download DPO report format"
          className="absolute right-0 top-full z-30 mt-1 grid min-w-[16rem] gap-0.5 rounded-lg border border-line-2 bg-ink-2 p-1 shadow-lg"
        >
          {FORMAT_OPTIONS.map((opt) => (
            <button
              key={opt.format}
              type="button"
              role="menuitem"
              onClick={() => void pick(opt.format)}
              className="rounded-md px-3 py-2 text-left text-xs text-foreground transition-colors hover:bg-glass-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hush"
            >
              {opt.label}
            </button>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="mt-1 text-xs text-raw">
          {error}
        </p>
      )}
    </div>
  );
}
