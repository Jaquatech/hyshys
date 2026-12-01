import { Panel } from "@/components/ui/panel";
import { Token } from "@/components/ui/token";
import type { LabelStat } from "@/lib/api-overview";
import { groupHits } from "@/lib/label-groups";

// "What was hushed": one stacked bar and a row per group (People and contact, Network, Secrets, Money, Company, Your rules).
export function HushedPanel({ byLabel }: { byLabel: LabelStat[] }) {
  const groups = groupHits(byLabel);
  const total = groups.reduce((sum, g) => sum + g.hits, 0);

  return (
    <Panel
      title="What was hushed"
      subtitle="Values replaced, by kind. Values themselves are never stored."
      className="h-full min-w-0 lg:col-span-6"
    >
      {groups.length === 0 ? (
        <p className="text-sm text-text-2">Nothing was hushed in this window.</p>
      ) : (
        <>
          <div aria-hidden="true" className="mt-1.5 mb-4 flex h-3 gap-0.5 overflow-hidden rounded-full">
            {groups.map((g) => (
              <span key={g.group.id} style={{ flex: g.hits, backgroundColor: g.group.color }} />
            ))}
          </div>
          <ul>
            {groups.map((g) => (
              <li
                key={g.group.id}
                className="grid grid-cols-[16px_1fr_auto_auto] items-center gap-2.5 border-b border-line py-[7px] last:border-0"
              >
                <span aria-hidden="true" className="size-2.5 rounded-[3px]" style={{ backgroundColor: g.group.color }} />
                <span className="min-w-0 text-sm">
                  {g.group.name}
                  {g.group.note !== "" && <span className="ml-2 text-[12.5px] text-text-3">{g.group.note}</span>}
                </span>
                <Token>{g.labels[0].label}</Token>
                <b className="text-right font-semibold tabular-nums" title={`${Math.round((g.hits / total) * 100)}%`}>
                  {g.hits.toLocaleString("en-US")}
                </b>
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}
