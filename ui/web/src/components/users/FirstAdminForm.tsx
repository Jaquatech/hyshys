import { useState, type FormEvent } from "react";
import { PasswordField } from "@/components/users/PasswordField";
import { useAuth } from "@/components/auth/auth-context";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { newPasswordProblem, usernameProblem } from "@/lib/account-model";
import { errorMessage } from "@/lib/utils";

// Shown on the Users page while no users exist. Creating the first admin turns sign-in on and signs them in.
export function FirstAdminForm() {
  const { setUpFirstAdmin } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = username.trim();
    const problem = usernameProblem(name) ?? newPasswordProblem(password, repeat);
    if (problem !== null) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // On success the provider holds the new admin, so this page is replaced by the user table.
      await setUpFirstAdmin(name, password);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Card className="max-w-md">
      <CardHeader className="grid gap-1">
        <h2 className="text-lg font-semibold">Create first admin</h2>
        <CardDescription>
          No users exist yet, so sign-in is off. The first admin account turns it on and signs you in.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <div className="grid gap-2">
            <Label htmlFor="first-admin-name">Username</Label>
            <Input
              id="first-admin-name"
              value={username}
              disabled={busy}
              autoComplete="username"
              spellCheck={false}
              onChange={(event) => setUsername(event.target.value)}
            />
          </div>
          <PasswordField id="first-admin-password" label="Password" value={password} disabled={busy} onChange={setPassword} />
          <div className="grid gap-2">
            <Label htmlFor="first-admin-repeat">Repeat password</Label>
            <Input
              id="first-admin-repeat"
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
          <Button type="submit" disabled={busy}>
            {busy ? "Creating…" : "Create first admin"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
