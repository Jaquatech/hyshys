import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";

// "Soon" page: pass-through mode is on the roadmap. It makes no API calls.
export function RelayRoutesPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Relay routes"
        purpose="Pass-through mode for any JSON or form API, not only AI models: clean outgoing payloads with the same rules, send them to a fixed target, log what was hushed."
      />
      <Panel title="Coming in a later release">
        <p className="max-w-2xl text-sm text-text-2">
          Example: forward ticket webhooks from your service desk to an external analytics tool, with emails and IBANs
          replaced. See the roadmap for details.
        </p>
      </Panel>
    </div>
  );
}
