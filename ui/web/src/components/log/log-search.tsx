import { useEffect, useState } from "react";
import { SEARCH_MAX } from "@/lib/log";

export const SEARCH_DEBOUNCE_MS = 300;

interface LogSearchProps {
  // The search text in the URL.
  value: string;
  // Called with the text once the typing has paused (or at once when cleared with Esc).
  onCommit: (q: string) => void;
}

// The text search of the Log page. It sends the text after a short pause, so each keystroke is not a request.
export function LogSearch({ value, onCommit }: LogSearchProps) {
  const [draft, setDraft] = useState(value);

  // The URL changed by other means (Reset, a link): show its text.
  useEffect(() => setDraft(value), [value]);

  useEffect(() => {
    if (draft === value) return;
    const timer = setTimeout(() => onCommit(draft), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // Only the typed text starts a new pause; the committed value comes back through the URL.
  }, [draft]);

  return (
    <input
      type="search"
      aria-label="Search events"
      placeholder="Client, model or error text"
      maxLength={SEARCH_MAX}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Escape" && draft !== "") {
          event.preventDefault();
          setDraft("");
          onCommit("");
        }
      }}
      className="h-9 w-64 rounded-md border border-input bg-background px-3 text-sm shadow-sm placeholder:text-muted-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    />
  );
}
