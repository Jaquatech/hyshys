import { useAuth } from "@/components/auth/auth-context";
import { FirstAdminForm } from "@/components/users/FirstAdminForm";
import { UsersPanel } from "@/components/users/UsersPanel";
import { Card, CardContent } from "@/components/ui/card";

// Users (ui/src/routes/users.ts). With no users yet it offers the first admin; a viewer sees a notice;
// an admin gets the table.
export function UsersPage() {
  const { setupRequired, user } = useAuth();

  if (setupRequired) {
    return (
      <div className="grid gap-4">
        <h1 className="text-xl font-semibold">Users</h1>
        <FirstAdminForm />
      </div>
    );
  }

  if (user?.role === "viewer") {
    return (
      <Card className="max-w-2xl">
        <CardContent className="pt-6 text-sm text-muted-foreground">
          <h1 className="mb-2 text-xl font-semibold text-foreground">Users</h1>
          Only admins can manage users.
        </CardContent>
      </Card>
    );
  }

  return <UsersPanel />;
}
