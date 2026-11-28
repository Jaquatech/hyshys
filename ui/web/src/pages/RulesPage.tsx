import { AllowlistCard } from "@/components/rules/AllowlistCard";
import { RulesInbox } from "@/components/rules/RulesInbox";
import { PageHeader } from "@/components/ui/page-header";

export function RulesPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Rules"
        purpose="Rules decide which values are replaced before a prompt leaves this machine. When two rules match the same text, the one higher in the list wins."
      />
      <RulesInbox />
      <AllowlistCard />
    </div>
  );
}
