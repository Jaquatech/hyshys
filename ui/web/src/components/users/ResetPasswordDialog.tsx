import { useState, type FormEvent } from "react";
import { PasswordField } from "@/components/users/PasswordField";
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
import { newPasswordProblem } from "@/lib/account-model";
import { updateUser, type UserView } from "@/lib/api-users";
import { errorMessage } from "@/lib/utils";

interface ResetPasswordDialogProps {
  // The user whose password is reset; null closes the dialog.
  user: UserView | null;
  onClose: () => void;
  onDone: () => void;
}

// Sets a new password for another user. Their sessions end, so they must sign in again.
export function ResetPasswordDialog({ user, onClose, onDone }: ResetPasswordDialogProps) {
  return (
    <Dialog
      open={user !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent>{user !== null && <ResetPasswordForm user={user} onClose={onClose} onDone={onDone} />}</DialogContent>
    </Dialog>
  );
}

function ResetPasswordForm({ user, onClose, onDone }: { user: UserView; onClose: () => void; onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const problem = newPasswordProblem(password, repeat);
    if (problem !== null) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await updateUser(user.id, { password });
      onDone();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Reset password for {user.username}</DialogTitle>
        <DialogDescription>
          Their current sessions end at once. Tell them the new password through a channel you trust.
        </DialogDescription>
      </DialogHeader>
      <form onSubmit={submit} className="grid gap-4" noValidate>
        <PasswordField id="reset-password" label="New password" value={password} disabled={busy} onChange={setPassword} />
        <div className="grid gap-2">
          <Label htmlFor="reset-repeat">Repeat new password</Label>
          <Input
            id="reset-repeat"
            type="password"
            value={repeat}
            disabled={busy}
            autoComplete="new-password"
            onChange={(event) => setRepeat(event.target.value)}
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
            {busy ? "Saving…" : "Reset password"}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
