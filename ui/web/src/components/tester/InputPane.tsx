import { useMemo, useRef, type ReactNode } from "react";
import { Panel } from "@/components/ui/panel";
import { RawValue } from "@/components/ui/raw-value";
import { MAX_TEXT_BYTES, toCharMatches } from "@/lib/tester";
import type { TestMatch } from "@/lib/types";
import { cn } from "@/lib/utils";

interface InputPaneProps {
  text: string;
  bytes: number;
  onTextChange: (text: string) => void;
  // Matches of the last answer and the text they were found in. Offsets only fit that text.
  matches: readonly TestMatch[];
  matchedText: string | null;
}

// Same box metrics for the textarea and the mirror behind it, so the underlines line up with the text.
const BOX = "w-full rounded-xl border p-3.5 font-mono text-[13.5px] leading-[1.7] whitespace-pre-wrap break-words";

// "Your text": the textarea, with each value the rules found underlined in coral (RawValue). The underlines are drawn
// by a transparent mirror of the text behind the textarea.
export function InputPane({ text, bytes, onTextChange, matches, matchedText }: InputPaneProps) {
  const mirror = useRef<HTMLDivElement>(null);
  const tooLong = bytes > MAX_TEXT_BYTES;

  const nodes = useMemo<ReactNode[]>(() => {
    if (matchedText !== text) return [text];
    const out: ReactNode[] = [];
    let pos = 0;
    for (const m of toCharMatches(text, matches)) {
      if (m.charStart > pos) out.push(text.slice(pos, m.charStart));
      out.push(<RawValue key={m.index}>{text.slice(m.charStart, m.charEnd)}</RawValue>);
      pos = m.charEnd;
    }
    if (pos < text.length) out.push(text.slice(pos));
    return out;
  }, [text, matches, matchedText]);

  return (
    <Panel title="Your text" subtitle="Real values are underlined." className="flex min-h-0 flex-col">
      <div className="relative min-h-[250px] flex-1">
        <div
          ref={mirror}
          aria-hidden
          data-testid="input-mirror"
          className={cn(BOX, "pointer-events-none absolute inset-0 overflow-hidden border-transparent text-transparent")}
        >
          {nodes}
          {/* A trailing newline needs a line of its own to keep the heights equal. */}
          {"\n"}
        </div>
        <textarea
          aria-label="Text to test"
          spellCheck={false}
          value={text}
          onChange={(e) => onTextChange(e.target.value)}
          onScroll={(e) => {
            if (mirror.current) mirror.current.scrollTop = e.currentTarget.scrollTop;
          }}
          className={cn(
            BOX,
            "relative h-full min-h-[250px] resize-none border-line bg-transparent text-text caret-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          )}
        />
      </div>
      <p
        className={cn("mt-2 text-[12.5px] tabular-nums", tooLong ? "text-raw" : "text-text-3")}
        role={tooLong ? "alert" : undefined}
      >
        {tooLong
          ? `The text is over ${MAX_TEXT_BYTES} bytes, so the rules are not run. Shorten it.`
          : text.trim() === ""
            ? "Type or paste some text to see what the rules match."
            : `${bytes} / ${MAX_TEXT_BYTES} bytes`}
      </p>
    </Panel>
  );
}
