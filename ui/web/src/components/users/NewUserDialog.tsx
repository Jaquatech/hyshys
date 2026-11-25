import { useState, type FormEvent } from "react";
import { PasswordField } from "@/components/users/PasswordField";
import { RoleSelect } from "@/components/users/RoleSelect";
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
import { passwordProblem, usernameProblem } from "@/lib/account-model";
import { createUser, type UserView } from "@/lib/api-users";
import type { Role } from "@/lib/api-auth";
import { errorMessage } from "@/lib/utils";

interface NewUserDialogProps {
  open: boolean;
  onClose: () => void;
  onCreated: (user: UserView) => void;
}

// Username, password (with show toggle) and role. The form lives inside the dialog, so reopening starts empty.
export function NewUserDialog({ open, onClose, onCreated }: NewUserDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent>{open && <NewUserForm onClose={onClose} onCreated={onCreated} />}</DialogContent>
    </Dialog>
  );
}

function NewUserForm({ onClose, onCreated }: Omit<NewUserDialogProps, "open">) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("viewer");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = username.trim();
    const problem = usernameProblem(name) ?? passwordProblem(password);
    if (problem !== null) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onCreated(await createUser(name, password, role));
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>New user</DialogTitle>
        <DialogDescription>The user signs in with this username and password.</DialogDescription>
      </DialogHeader>
      <form onSubmit={submit} className="grid gap-4" noValidate>
        <div className="grid gap-2">
          <Label htmlFor="new-user-name">Username</Label>
          <Input
            id="new-user-name"
            value={username}
            disabled={busy}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setUsername(event.target.value)}
          />
        </div>
        <PasswordField id="new-user-password" label="Password" value={password} disabled={busy} onChange={setPassword} />
        <div className="grid gap-2">
          <Label htmlFor="new-user-role">Role</Label>
          <RoleSelect id="new-user-role" label="Role" value={role} disabled={busy} onChange={setRole} />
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
            {busy ? "Creating…" : "Create user"}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
