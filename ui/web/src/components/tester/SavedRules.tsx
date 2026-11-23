import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { listRules } from "@/lib/api";
import { describeTestError } from "@/lib/tester";
import type { Rule } from "@/lib/types";

type Load = { status: "loading" } | { status: "ready"; rules: Rule[] } | { status: "error"; message: string };

// Read-only list of the saved rules. The engine runs these in "Run saved rules" mode.
export function SavedRules() {
  const [load, setLoad] = useState<Load>({ status: "loading" });

  useEffect(() => {
    let active = true;
    listRules()
      .then((rules) => {
        if (!active) return;
        if (!Array.isArray(rules)) {
          setLoad({ status: "error", message: "Saved rules could not be read." });
          return;
        }
        setLoad({ status: "ready", rules });
      })
      .catch((err: unknown) => {
        if (active) setLoad({ status: "error", message: describeTestError(err) });
      });
    return () => {
      active = false;
    };
  }, []);

  if (load.status === "loading") return <p className="text-sm text-muted-foreground">Loading saved rules…</p>;
  if (load.status === "error") return <p className="text-sm text-destructive">{load.message}</p>;
  if (load.rules.length === 0) {
    return <p className="text-sm text-muted-foreground">No saved rules are enabled yet.</p>;
  }

  return (
    <ul className="flex flex-col gap-2" aria-label="Saved rules">
      {load.rules.map((rule) => (
        <li key={rule.id} className="flex flex-col gap-1 rounded-md border border-border bg-background p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{rule.name}</span>
            <Badge variant="violet">{rule.label}</Badge>
            <Badge variant={rule.enabled ? "default" : "outline"}>{rule.enabled ? "enabled" : "disabled"}</Badge>
          </div>
          <code className="truncate text-xs text-muted-foreground">{rule.pattern}</code>
        </li>
      ))}
    </ul>
  );
}
