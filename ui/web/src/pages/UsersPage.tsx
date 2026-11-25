import { useAuth } from "@/components/auth/auth-context";
import { FirstAdminForm } from "@/components/users/FirstAdminForm";
import { UsersPanel } from "@/components/users/UsersPanel";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";

const USERS_PURPOSE = "Sign-in for the admin UI, so only people you choose can see dry runs and change rules.";

// Users (ui/src/routes/users.ts). With no users yet it offers the first admin; a viewer sees a notice;
// an admin gets the table.
export function UsersPage() {
  const { setupRequired, user } = useAuth();

  if (setupRequired) {
    return (
      <div className="grid gap-4">
        <PageHeader title="Users" purpose={USERS_PURPOSE} />
        <FirstAdminForm />
      </div>
    );
  }

  if (user?.role === "viewer") {
    return (
      <div className="grid gap-4">
        <PageHeader title="Users" purpose={USERS_PURPOSE} />
        <Card className="max-w-2xl">
          <CardContent className="pt-6 text-sm text-muted-foreground">Only admins can manage users.</CardContent>
        </Card>
      </div>
    );
  }

  return <UsersPanel />;
}
