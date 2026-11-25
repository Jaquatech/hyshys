import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/components/auth/auth-context";
import { errorMessage } from "@/lib/utils";

// The only screen while users exist and nobody is signed in: no sidebar. On success the app shows the page
// the user asked for, because the URL does not change.
export function SignInPage() {
  const { signIn } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(username, password);
    } catch (err) {
      setError(errorMessage(err));
      setPassword("");
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 p-6">
      <img src="/hyshys-logo-stacked-transparent.png" alt="HysHys" className="h-auto w-44" />
      <Card className="w-full max-w-sm">
        <CardHeader className="grid gap-1">
          <h1 className="text-lg font-semibold">Sign in</h1>
          <p className="text-[12.5px] text-text-2">
            Dry runs contain real prompt text, so only signed-in users can see them.
          </p>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="grid gap-4" noValidate>
            <div className="grid gap-2">
              <Label htmlFor="sign-in-username">Username</Label>
              <Input
                id="sign-in-username"
                value={username}
                disabled={busy}
                autoFocus
                autoComplete="username"
                spellCheck={false}
                onChange={(event) => setUsername(event.target.value)}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="sign-in-password">Password</Label>
              <Input
                id="sign-in-password"
                type="password"
                value={password}
                disabled={busy}
                autoComplete="current-password"
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>
            {error !== null && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <Button type="submit" disabled={busy}>
              {busy ? "Signing in…" : "Sign in"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
