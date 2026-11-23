import { useEffect, useState } from "react";
import { getHealth } from "@/lib/api";
import { cn } from "@/lib/utils";

const POLL_MS = 10_000;

// Polls GET /api/health every 10 seconds and shows whether the admin API answers.
export function HealthIndicator() {
  const [online, setOnline] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    const check = () => {
      getHealth().then(
        () => {
          if (active) setOnline(true);
        },
        () => {
          if (active) setOnline(false);
        },
      );
    };
    check();
    const timer = setInterval(check, POLL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  const label = online === null ? "Checking API" : online ? "API online" : "API offline";
  return (
    <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
      <span
        aria-hidden="true"
        className={cn(
          "size-2 shrink-0 rounded-full",
          online === null ? "bg-muted-foreground" : online ? "bg-primary" : "bg-destructive",
        )}
      />
      <span>{label}</span>
    </div>
  );
}
