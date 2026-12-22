import { Link } from "react-router-dom";
import { Panel } from "@/components/ui/panel";
import { buttonVariants } from "@/components/ui/button";
import type { ClientStat, ShadowClientStat } from "@/lib/api-overview";
import { cn } from "@/lib/utils";

const BADGE = "inline-flex items-center rounded-full border px-2 py-px text-xs";

interface ClientsPanelProps {
  clients: ClientStat[];
  shadowClients?: ShadowClientStat[];
}

// "Clients": who sent requests in the window and which rule set protected them. The key cell shows a badge only when
// an active database key is known; a client that uses a key from HYSHYS_CLIENT_KEYS is not visible here, so no
// badge does not mean "header only".
export function ClientsPanel({ clients, shadowClients = [] }: ClientsPanelProps) {
  const shadowSet = new Set(shadowClients.filter((s) => s.shadow_requests > 0).map((s) => s.client));
  return (
    <Panel
      title="Clients"
      subtitle="Who sent requests, and which rule set protected them."
      actions={
        <Link to="/clients" className={cn(buttonVariants({ variant: "ghost", size: "sm" }))}>
          All clients
        </Link>
      }
      className="h-full min-w-0 lg:col-span-6"
    >
      {clients.length === 0 ? (
        <p className="text-sm text-text-2">No client sent a request in this window.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="text-left text-[12.5px] font-medium text-text-3">
                <th className="border-b border-line px-2.5 py-2 font-medium">Client</th>
                <th className="border-b border-line px-2.5 py-2 font-medium">Rule set</th>
                <th className="border-b border-line px-2.5 py-2 text-right font-medium">Requests</th>
                <th className="border-b border-line px-2.5 py-2 text-right font-medium">Hushed</th>
                <th className="border-b border-line px-2.5 py-2 font-medium">Key</th>
              </tr>
            </thead>
            <tbody>
              {clients.map((c) => (
                <tr key={c.client} className="text-text-2">
                  <td className="border-b border-line px-2.5 py-2.5 whitespace-nowrap text-foreground">
                    {c.client || "unknown client"}
                  </td>
                  <td className="border-b border-line px-2.5 py-2.5 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1.5">
                      {c.rule_set === "default" ? (
                        "default"
                      ) : (
                        <span className={cn(BADGE, "border-line-2 bg-hush/15 text-hush")}>{c.rule_set}</span>
                      )}
                      {shadowSet.has(c.client) && (
                        <span
                          className={cn(BADGE, "border-warning/40 bg-warning/10 text-warning")}
                          title="Shadow mode: reports only, requests forwarded unchanged"
                        >
                          Shadow
                        </span>
                      )}
                    </span>
                  </td>
                  <td className="border-b border-line px-2.5 py-2.5 text-right tabular-nums">
                    {c.requests.toLocaleString("en-US")}
                  </td>
                  <td className="border-b border-line px-2.5 py-2.5 text-right tabular-nums">
                    {c.hits.toLocaleString("en-US")}
                  </td>
                  <td className="border-b border-line px-2.5 py-2.5">
                    {c.has_key && <span className={cn(BADGE, "border-safe/30 bg-safe/10 text-safe")}>key</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
