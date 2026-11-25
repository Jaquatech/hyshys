import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useAuth } from "@/components/auth/auth-context";
import { SignInPage } from "@/pages/SignInPage";

// Decides what the app shows: the sign-in page alone while users exist and nobody is signed in, the app
// otherwise (also before the first user exists, when sign-in is still off).
export function AuthGate({ children }: { children: ReactNode }) {
  const auth = useAuth();

  if (auth.loading) return <p className="p-6 text-sm text-muted-foreground">Loading…</p>;

  if (auth.loadError !== null) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <Card className="w-full max-w-sm">
          <CardContent className="grid gap-4 pt-6">
            <p role="alert" className="text-sm text-destructive">
              Could not reach the admin API: {auth.loadError}
            </p>
            <Button onClick={() => void auth.reload()}>Try again</Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!auth.setupRequired && auth.user === null) return <SignInPage />;
  return <>{children}</>;
}
