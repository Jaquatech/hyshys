import { useEffect, useState } from "react";
import { useCanWrite } from "@/components/auth/auth-context";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { getRequireKey, setRequireKey } from "@/lib/api-settings";
import { errorMessage } from "@/lib/utils";

interface RequireKeyCardProps {
  // Active database keys, from the clients list; null while that list is still loading.
  activeKeys: number | null;
  // Clients without an active database key, which the switch would turn away; null while loading.
  headerOnly?: number | null;
}

function headerOnlyText(count: number): string {
  if (count === 0) return "Every client has a proxy key, so none would be refused.";
  return `${count} ${count === 1 ? "client has" : "clients have"} no proxy key and would be refused.`;
}

// The "Require API key" switch (ui/src/routes/settings.ts). The saved state is loaded on mount. Turning it on asks for
// confirmation first; turning it off saves at once.
export function RequireKeyCard({ activeKeys, headerOnly = null }: RequireKeyCardProps) {
  const canWrite = useCanWrite();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    let live = true;
    getRequireKey()
      .then((state) => {
        if (live) setEnabled(state.enabled);
      })
      .catch((err: unknown) => {
        if (live) setLoadError(errorMessage(err));
      });
    return () => {
      live = false;
    };
  }, []);

  const save = async (next: boolean) => {
    setBusy(true);
    setSaveError(null);
    try {
      const state = await setRequireKey(next);
      setEnabled(state.enabled);
      setConfirmOpen(false);
    } catch (err) {
      setSaveError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const onCheckedChange = (checked: boolean) => {
    if (checked) {
      setSaveError(null);
      setConfirmOpen(true);
    } else {
      void save(false);
    }
  };

  return (
    <Card>
      <CardContent className="flex flex-wrap items-center justify-between gap-4 pt-6">
        <div className="grid max-w-2xl gap-1">
          <h2 id="require-key-label" className="text-base font-semibold">
            Require API key
          </h2>
          <p className="text-sm text-muted-foreground">
            When on, requests without a valid key are rejected with 401. Off: requests without a key use the
            X-HysHys-Client header or the default rule set.
          </p>
          {headerOnly !== null && (
            <p
              data-testid="header-only-count"
              className={headerOnly > 0 ? "text-sm text-warning" : "text-sm text-muted-foreground"}
            >
              {headerOnlyText(headerOnly)}
            </p>
          )}
          {loadError !== null && (
            <p role="alert" className="text-sm text-destructive">
              Could not load the setting: {loadError}
            </p>
          )}
          {saveError !== null && !confirmOpen && (
            <p role="alert" className="text-sm text-destructive">
              Could not save the setting: {saveError}
            </p>
          )}
        </div>
        {canWrite ? (
          <Switch
            aria-labelledby="require-key-label"
            checked={enabled === true}
            disabled={enabled === null || busy || loadError !== null}
            onCheckedChange={onCheckedChange}
          />
        ) : (
          <span className="text-sm font-medium text-text-2">{enabled === null ? "…" : enabled ? "On" : "Off"}</span>
        )}
      </CardContent>

      <Dialog
        open={confirmOpen}
        onOpenChange={(next) => {
          if (!next && !busy) setConfirmOpen(false);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Require an API key?</DialogTitle>
            <DialogDescription>
              Clients without a valid key will be rejected with 401. This includes clients that only send the
              X-HysHys-Client header.
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm">
            Active database keys: <span className="font-semibold">{activeKeys ?? "…"}</span>
          </p>
          {activeKeys === 0 && (
            <p role="alert" className="text-sm text-destructive">
              There are no active keys. All clients will be locked out unless their keys come from HYSHYS_CLIENT_KEYS.
            </p>
          )}
          {saveError !== null && confirmOpen && (
            <p role="alert" className="text-sm text-destructive">
              Could not save the setting: {saveError}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={() => void save(true)} disabled={busy}>
              Turn on
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
