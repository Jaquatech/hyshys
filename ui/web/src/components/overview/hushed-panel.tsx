import { Badge } from "@/components/ui/badge";
import { Panel } from "@/components/ui/panel";
import { Token } from "@/components/ui/token";
import type { LabelStat } from "@/lib/api-overview";
import { groupHits } from "@/lib/label-groups";

interface HushedPanelProps {
  byLabel: LabelStat[];
  wouldHushByLabel?: LabelStat[];
  shadowEvents?: number;
}

// "What was hushed": one stacked bar and a row per group (People and contact, Network, Secrets, Money, Company, Your rules).
export function HushedPanel({ byLabel, wouldHushByLabel = [], shadowEvents = 0 }: HushedPanelProps) {
  const groups = groupHits(byLabel);
  const total = groups.reduce((sum, g) => sum + g.hits, 0);
  const shadowGroups = groupHits(wouldHushByLabel);
  const shadowTotal = shadowGroups.reduce((sum, g) => sum + g.hits, 0);
  const hasShadow = shadowEvents > 0 || shadowGroups.length > 0;

  return (
    <Panel
      title="What was hushed"
      subtitle="Values replaced, by kind. Values themselves are never stored."
      actions={
        hasShadow ? (
          <Badge
            variant="outline"
            className="border-warning/40 bg-warning/10 text-warning"
            title="Shadow mode: reports what would be replaced while forwarding the original request unchanged"
          >
            Shadow
          </Badge>
        ) : undefined
      }
      className="h-full min-w-0 lg:col-span-6"
    >
      {groups.length === 0 && !hasShadow ? (
        <p className="text-sm text-text-2">Nothing was hushed in this window.</p>
      ) : (
        <>
          {groups.length > 0 ? (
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
          ) : (
            <p className="text-sm text-text-2">Nothing was hushed in enforce mode in this window.</p>
          )}
          {shadowGroups.length > 0 && (
            <div className="mt-4 border-t border-line pt-3">
              <p className="mb-2 flex items-center justify-between text-[12.5px] font-medium text-text-2">
                <span>Would hush (shadow)</span>
                <span className="tabular-nums text-warning">{shadowTotal.toLocaleString("en-US")}</span>
              </p>
              <ul>
                {shadowGroups.map((g) => (
                  <li
                    key={`shadow-${g.group.id}`}
                    className="grid grid-cols-[16px_1fr_auto_auto] items-center gap-2.5 border-b border-line py-[6px] last:border-0"
                  >
                    <span
                      aria-hidden="true"
                      className="size-2.5 rounded-[3px] opacity-70"
                      style={{ backgroundColor: g.group.color }}
                    />
                    <span className="min-w-0 text-sm text-text-2">{g.group.name}</span>
                    <Token>{g.labels[0].label}</Token>
                    <b className="text-right font-semibold tabular-nums text-warning">
                      {g.hits.toLocaleString("en-US")}
                    </b>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </Panel>
  );
}
