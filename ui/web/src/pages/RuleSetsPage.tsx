import { RuleSetsInbox } from "@/components/rule-sets/RuleSetsInbox";
import { PageHeader } from "@/components/ui/page-header";

export function RuleSetsPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Rule sets"
        purpose="A rule set chooses which rules protect a client. A client without a set uses default, which always has every rule."
      />
      <RuleSetsInbox />
    </div>
  );
}
