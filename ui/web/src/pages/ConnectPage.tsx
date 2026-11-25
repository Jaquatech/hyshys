import { Link } from "react-router-dom";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";

// Placeholder until the guided first-run steps land (ui06). It makes no API calls.
export function ConnectPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Connect a client"
        purpose="Point any OpenAI-compatible tool at HysHys instead of the provider. The tool keeps working the same way; HysHys cleans what it sends."
      />
      <Panel title="Guided setup is coming" subtitle="Until then, create the client's key on the Clients page.">
        <p className="max-w-2xl text-sm text-text-2">
          Name the client, create its key and change the tool's base URL to the live listener. Open{" "}
          <Link to="/clients" className="text-hush underline">
            Clients
          </Link>{" "}
          to create a key.
        </p>
      </Panel>
    </div>
  );
}
