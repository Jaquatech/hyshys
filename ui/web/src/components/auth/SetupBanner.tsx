import { useNavigate } from "react-router-dom";
import { useAuth } from "@/components/auth/auth-context";
import { Button } from "@/components/ui/button";

// Slim strip at the top while no users exist: sign-in is off until the first admin is created on the Users page.
export function SetupBanner() {
  const { setupRequired } = useAuth();
  const navigate = useNavigate();
  if (!setupRequired) return null;

  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-primary/10 px-6 py-2 text-sm">
      <span>Sign-in is off. Create the first admin account to turn it on.</span>
      <Button size="sm" variant="outline" onClick={() => navigate("/users")}>
        Go to Users
      </Button>
    </div>
  );
}
