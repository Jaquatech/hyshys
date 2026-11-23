import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

const FEEDBACK_MS = 1_500;

// Copies text to the clipboard and says so for a moment. Shows "Copy failed" when the clipboard is unavailable.
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");

  useEffect(() => {
    if (status === "idle") return;
    const timer = setTimeout(() => setStatus("idle"), FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [status]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  };

  const caption = status === "copied" ? "Copied" : status === "failed" ? "Copy failed" : label;
  return (
    <Button variant="outline" size="sm" onClick={copy}>
      {caption}
    </Button>
  );
}
