import { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { READ_ONLY_TIP, useCanWrite } from "@/components/auth/auth-context";
import { ClientTable } from "@/components/clients/ClientTable";
import { KeyShownDialog } from "@/components/clients/KeyShownDialog";
import { keyName } from "@/components/clients/clients-model";
import { NewKeyDialog } from "@/components/clients/NewKeyDialog";
import { RequireKeyCard } from "@/components/clients/RequireKeyCard";
import { ConfirmDialog } from "@/components/rules/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  listClientKeys,
  revokeClientKey,
  type ClientKey,
  type ClientOverview,
  type CreatedKey,
} from "@/lib/api-client-keys";
import { errorMessage } from "@/lib/utils";

interface RevokeTarget {
  key: ClientKey;
  client: string;
}

// Clients and their API keys (ui/src/routes/client-keys.ts). The list is reloaded after every action.
// A new key is shown once, from component state only: closing its dialog drops it.
export function ClientsPage() {
  const canWrite = useCanWrite();
  const [clients, setClients] = useState<ClientOverview[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  // undefined: the "New client" dialog is closed or open with a typed name; a string: "New key" for that client.
  const [newKeyFor, setNewKeyFor] = useState<{ client?: string } | null>(null);
  const [created, setCreated] = useState<CreatedKey | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<RevokeTarget | null>(null);
  const [revokeBusy, setRevokeBusy] = useState(false);
  const [revokeError, setRevokeError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setClients(await listClientKeys());
      setLoadError(null);
    } catch (err) {
      setLoadError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const onCreated = (key: CreatedKey) => {
    setNewKeyFor(null);
    setCreated(key);
    setExpanded(key.client);
    void load();
  };

  const confirmRevoke = async () => {
    if (revokeTarget === null) return;
    setRevokeBusy(true);
    setRevokeError(null);
    try {
      await revokeClientKey(revokeTarget.key.id);
      setRevokeTarget(null);
      await load();
    } catch (err) {
      setRevokeError(errorMessage(err));
    } finally {
      setRevokeBusy(false);
    }
  };

  // Active database keys across all clients: what the "Require API key" confirmation reports. Null until loaded.
  const activeKeys =
    clients === null ? null : clients.reduce((n, c) => n + c.keys.filter((k) => k.revoked_at === null).length, 0);

  return (
    <div className="grid gap-4">
      <RequireKeyCard activeKeys={activeKeys} />

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h1 className="text-xl font-semibold">Clients</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            The clients that send requests to the proxy, with their API keys. A key is shown once when it is created and
            stored only as a hash.
          </p>
        </div>
        <Button
          onClick={() => setNewKeyFor({})}
          disabled={!canWrite}
          title={canWrite ? undefined : READ_ONLY_TIP}
        >
          <Plus className="size-4" aria-hidden />
          New client
        </Button>
      </div>

      {loadError !== null && (
        <p role="alert" className="text-sm text-destructive">
          Could not load clients: {loadError}
        </p>
      )}

      {clients === null && loadError === null && <p className="text-sm text-muted-foreground">Loading clients…</p>}

      {clients !== null && clients.length === 0 && (
        <Card>
          <CardContent className="grid gap-2 pt-6 text-sm text-muted-foreground">
            <p>No clients yet.</p>
            <p>
              Create one with New client to get an API key for it. Clients can also come from HYSHYS_CLIENT_KEYS (the
              fallback in the environment); they appear here once they have sent requests or have a rule set assigned.
            </p>
          </CardContent>
        </Card>
      )}

      {clients !== null && clients.length > 0 && (
        <ClientTable
          clients={clients}
          expanded={expanded}
          onToggle={(name) => setExpanded((open) => (open === name ? null : name))}
          onNewKey={(name) => setNewKeyFor({ client: name })}
          onRevoke={(key, client) => {
            setRevokeError(null);
            setRevokeTarget({ key, client });
          }}
        />
      )}

      <NewKeyDialog
        open={newKeyFor !== null}
        client={newKeyFor?.client}
        onClose={() => setNewKeyFor(null)}
        onCreated={onCreated}
      />

      <KeyShownDialog created={created} onClose={() => setCreated(null)} />

      <ConfirmDialog
        open={revokeTarget !== null}
        title="Revoke this key?"
        description={
          revokeTarget === null
            ? ""
            : `Revoking "${keyName(revokeTarget.key)}" for ${revokeTarget.client} is permanent: a revoked key cannot be restored. A revoked key no longer identifies the client, so it must switch to a new key.`
        }
        confirmLabel="Revoke key"
        busy={revokeBusy}
        error={revokeError}
        onConfirm={() => void confirmRevoke()}
        onCancel={() => setRevokeTarget(null)}
      />
    </div>
  );
}
