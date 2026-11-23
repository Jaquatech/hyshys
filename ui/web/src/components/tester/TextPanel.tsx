import { Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { MAX_TEXT_BYTES } from "@/lib/tester";
import { cn } from "@/lib/utils";

interface TextPanelProps {
  text: string;
  bytes: number;
  onTextChange: (text: string) => void;
  autoRun: boolean;
  onAutoRunChange: (value: boolean) => void;
  // False when there is nothing to run (no text, too long, or no rule selected).
  canRun: boolean;
  onRun: () => void;
  onLoadSample: () => void;
}

// Centre column: the text to test, and the run controls under it.
export function TextPanel({
  text,
  bytes,
  onTextChange,
  autoRun,
  onAutoRunChange,
  canRun,
  onRun,
  onLoadSample,
}: TextPanelProps) {
  const tooLong = bytes > MAX_TEXT_BYTES;

  return (
    <>
      <CardHeader>
        <CardTitle>Test text</CardTitle>
      </CardHeader>
      <CardContent className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto">
        <Textarea
          aria-label="Test text"
          className="min-h-40 flex-1 resize-none font-mono"
          value={text}
          onChange={(e) => onTextChange(e.target.value)}
        />
        {tooLong && (
          <p className="text-sm text-destructive" role="alert">
            {`The text is over ${MAX_TEXT_BYTES} bytes, so the rules are not run. Shorten it.`}
          </p>
        )}
        {text.trim() === "" && (
          <p className="text-sm text-muted-foreground">Type or paste some text to see what the rules match.</p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" onClick={onRun} disabled={!canRun}>
            <Play aria-hidden />
            Run rules
          </Button>
          <div className="flex items-center gap-2">
            <Switch id="auto-run" checked={autoRun} onCheckedChange={onAutoRunChange} />
            <Label htmlFor="auto-run" className="text-sm">
              Run automatically
            </Label>
          </div>
          <span
            className={cn("text-xs tabular-nums", tooLong ? "text-destructive" : "text-muted-foreground")}
          >
            {`${bytes} / ${MAX_TEXT_BYTES} bytes`}
          </span>
          <Button
            variant="outline"
            size="sm"
            className="ml-auto"
            title="Replace the text with the sample"
            onClick={onLoadSample}
          >
            Load sample
          </Button>
        </div>
      </CardContent>
    </>
  );
}
