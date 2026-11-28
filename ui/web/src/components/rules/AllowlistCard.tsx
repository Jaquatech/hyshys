import { useEffect, useState } from "react";
import { useCanWrite } from "@/components/auth/auth-context";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { getAllowlist, setAllowlist } from "@/lib/api-settings";
import { errorMessage } from "@/lib/utils";

// One entry per line, as the user typed them; empty lines are dropped when saving.
const toEntries = (text: string) => text.split("\n").map((l) => l.trim()).filter((l) => l !== "");

// The allow list (ui/src/routes/settings.ts): text that is never replaced, even when a rule matches it.
// Only admins see this card; for a viewer it renders nothing and loads nothing.
export function AllowlistCard() {
  const canWrite = useCanWrite();
  const [text, setText] = useState("");
  const [saved, setSaved] = useState<string[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!canWrite) return;
    let live = true;
    getAllowlist()
      .then((res) => {
        if (!live) return;
        setSaved(res.entries);
        setText(res.entries.join("\n"));
      })
      .catch((err: unknown) => {
        if (live) setLoadError(errorMessage(err));
      });
    return () => {
      live = false;
    };
  }, [canWrite]);

  if (!canWrite) return null;

  const dirty = saved !== null && JSON.stringify(toEntries(text)) !== JSON.stringify(saved);

  const save = async () => {
    setBusy(true);
    setSaveError(null);
    try {
      const res = await setAllowlist(toEntries(text));
      setSaved(res.entries);
      setText(res.entries.join("\n"));
    } catch (err) {
      setSaveError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardContent className="grid gap-3 pt-6">
        <div className="grid max-w-2xl gap-1">
          <h2 className="text-base font-semibold">Allow list</h2>
          <p className="text-sm text-muted-foreground">
            Text that is never replaced, even when a rule matches it. One entry per line. An entry must equal the whole
            match, in any case.
          </p>
        </div>
        <Textarea
          aria-label="Allow list entries"
          rows={5}
          className="font-mono"
          value={text}
          disabled={saved === null}
          placeholder={"Acme Oy\nJane Example"}
          onChange={(e) => setText(e.target.value)}
        />
        {loadError !== null && <p className="text-sm text-destructive">Could not load the allow list: {loadError}</p>}
        {saveError !== null && (
          <p role="alert" className="text-sm text-destructive">
            Could not save: {saveError}
          </p>
        )}
        <div>
          <Button type="button" onClick={() => void save()} disabled={!dirty || busy}>
            Save
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
