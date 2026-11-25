import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createClientKey, type CreatedKey } from "@/lib/api-client-keys";
import { errorMessage } from "@/lib/utils";
import { clientNameError, labelError } from "./clients-model";

interface NewKeyDialogProps {
  open: boolean;
  // Set for "New key" on a client: the name is fixed. Unset for "New client": the name is typed.
  client?: string;
  onClose: () => void;
  // Called with the created key. The caller shows it once and closes this dialog.
  onCreated: (created: CreatedKey) => void;
}

// Asks for a client name (new client) or only for a label (new key), then creates the key.
export function NewKeyDialog({ open, client, onClose, onCreated }: NewKeyDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent>{open && <NewKeyForm client={client} onClose={onClose} onCreated={onCreated} />}</DialogContent>
    </Dialog>
  );
}

// Lives inside the dialog, so reopening the dialog starts with an empty form.
function NewKeyForm({ client, onClose, onCreated }: Omit<NewKeyDialogProps, "open">) {
  const locked = client !== undefined;
  const [name, setName] = useState(client ?? "");
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const target = (locked ? client : name).trim();
    const problem = clientNameError(target) ?? labelError(label);
    if (problem !== null) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onCreated(await createClientKey(target, label.trim()));
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{locked ? `New key for ${client}` : "New client"}</DialogTitle>
        <DialogDescription>
          {locked
            ? "Creates another API key for this client. The full key is shown once, right after."
            : "Creates the client with its first API key. The full key is shown once, right after."}
        </DialogDescription>
      </DialogHeader>
      <form onSubmit={submit} className="grid gap-4" noValidate>
        <div className="grid gap-2">
          <Label htmlFor="client-key-name">Client name</Label>
          <Input
            id="client-key-name"
            value={name}
            readOnly={locked}
            disabled={busy}
            onChange={(event) => setName(event.target.value)}
            placeholder="agentdesk"
            autoComplete="off"
            spellCheck={false}
          />
          <p className="text-xs text-muted-foreground">
            The name the client sends (its X-HysHys-Client header or the key's client). 1 to 64 letters, digits, . _ or -.
          </p>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="client-key-label">Key label (optional)</Label>
          <Input
            id="client-key-label"
            value={label}
            disabled={busy}
            onChange={(event) => setLabel(event.target.value)}
            placeholder="laptop"
            autoComplete="off"
          />
        </div>
        {error !== null && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? "Creating…" : locked ? "Create key" : "Create client"}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
