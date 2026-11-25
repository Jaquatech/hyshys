import { useState, type FormEvent } from "react";
import { ChevronUp, KeyRound, LogOut } from "lucide-react";
import { useAuth } from "@/components/auth/auth-context";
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
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { newPasswordProblem } from "@/lib/account-model";
import { errorMessage } from "@/lib/utils";

// The signed-in user at the bottom of the sidebar, with a small menu: Change password and Sign out.
// Hidden while no user is signed in (no users yet).
export function AccountMenu() {
  const { user, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const [changing, setChanging] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  if (user === null) return null;

  const onSignOut = async () => {
    setOpen(false);
    setSignOutError(null);
    try {
      await signOut();
    } catch (err) {
      setSignOutError(errorMessage(err));
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account of ${user.username}`}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-accent"
      >
        <span className="grid min-w-0 flex-1">
          <span className="truncate font-medium">{user.username}</span>
          <span className="text-xs text-muted-foreground">{user.role}</span>
        </span>
        <ChevronUp className="size-4 shrink-0 opacity-60" aria-hidden="true" />
      </button>

      {open && (
        <div role="menu" className="absolute bottom-full left-0 right-0 mb-1 grid gap-1 rounded-md border border-border bg-popover p-1 shadow-md">
          <button
            type="button"
            role="menuitem"
            className="flex items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-accent"
            onClick={() => {
              setOpen(false);
              setChanging(true);
            }}
          >
            <KeyRound className="size-4" aria-hidden="true" />
            Change password
          </button>
          <button
            type="button"
            role="menuitem"
            className="flex items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-accent"
            onClick={() => void onSignOut()}
          >
            <LogOut className="size-4" aria-hidden="true" />
            Sign out
          </button>
        </div>
      )}

      {signOutError !== null && (
        <p role="alert" className="text-xs text-destructive">
          {signOutError}
        </p>
      )}

      <ChangePasswordDialog open={changing} onClose={() => setChanging(false)} />
    </div>
  );
}

interface ChangePasswordDialogProps {
  open: boolean;
  onClose: () => void;
}

// Closing the dialog drops the typed values: the form lives inside the dialog content.
function ChangePasswordDialog({ open, onClose }: ChangePasswordDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent>{open && <ChangePasswordForm onClose={onClose} />}</DialogContent>
    </Dialog>
  );
}

function ChangePasswordForm({ onClose }: { onClose: () => void }) {
  const { changePassword } = useAuth();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (current === "") {
      setError("Enter your current password.");
      return;
    }
    const problem = newPasswordProblem(next, repeat);
    if (problem !== null) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await changePassword(current, next);
      setCurrent("");
      setNext("");
      setRepeat("");
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    }
    setBusy(false);
  };

  if (done) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>Password changed</DialogTitle>
          <DialogDescription>Your other sessions have been signed out. This one stays signed in.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </>
    );
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Change password</DialogTitle>
        <DialogDescription>Passwords are 10 to 200 characters.</DialogDescription>
      </DialogHeader>
      <form onSubmit={submit} className="grid gap-4" noValidate>
        <PasswordField
          id="change-current"
          label="Current password"
          value={current}
          disabled={busy}
          autoComplete="current-password"
          onChange={setCurrent}
        />
        <PasswordField id="change-new" label="New password" value={next} disabled={busy} onChange={setNext} />
        <div className="grid gap-2">
          <Label htmlFor="change-repeat">Repeat new password</Label>
          <Input
            id="change-repeat"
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
            {busy ? "Saving…" : "Change password"}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
