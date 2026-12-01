import { useMemo } from "react";
import type { NameResolver } from "@/components/tester/rule-names";
import { Panel } from "@/components/ui/panel";
import { RawValue } from "@/components/ui/raw-value";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Token } from "@/components/ui/token";
import { toCharMatches } from "@/lib/tester";
import type { TestMatch } from "@/lib/types";

interface MatchesTableProps {
  // The text the matches were found in (their offsets only fit it).
  text: string;
  matches: readonly TestMatch[];
  errors: readonly string[];
  resolveName: NameResolver;
}

// One row per match, in text order: the placeholder, the rule, the original value and where it was.
export function MatchesTable({ text, matches, errors, resolveName }: MatchesTableProps) {
  const rows = useMemo(() => toCharMatches(text, matches), [text, matches]);

  return (
    <Panel
      title="Matches"
      subtitle="Same value, same placeholder: the provider can still tell two different people apart."
    >
      {errors.length > 0 && (
        <div role="alert" className="mb-3 rounded-lg border border-raw/40 bg-raw/10 p-2 text-sm text-raw">
          <ul className="list-disc pl-5">
            {errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </div>
      )}
      {rows.length === 0 ? (
        <p className="text-sm text-text-3">No matches.</p>
      ) : (
        <table className="w-full table-fixed caption-bottom text-sm">
          <colgroup>
            <col className="w-[30%]" />
            <col className="w-[22%]" />
            <col />
            <col className="w-24" />
          </colgroup>
          <TableHeader>
            <TableRow>
              <TableHead className="px-2">Placeholder</TableHead>
              <TableHead className="px-2">Rule</TableHead>
              <TableHead className="px-2">Original</TableHead>
              <TableHead className="px-2 text-right">Position</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((m) => {
              const shown = resolveName(m.rule_name);
              return (
              <TableRow key={m.index}>
                <TableCell className="px-2">
                  <Token>{m.placeholder}</Token>
                </TableCell>
                <TableCell className="truncate px-2" title={shown.title}>
                  {shown.text}
                </TableCell>
                <TableCell className="truncate px-2 font-mono" title={m.value}>
                  <RawValue>{m.value}</RawValue>
                </TableCell>
                <TableCell className="px-2 text-right font-mono tabular-nums text-text-2">
                  {`${m.charStart}–${m.charEnd}`}
                </TableCell>
              </TableRow>
              );
            })}
          </TableBody>
        </table>
      )}
    </Panel>
  );
}
