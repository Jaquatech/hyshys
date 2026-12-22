import { useMemo, useState } from "react";
import type { NameResolver } from "@/components/tester/rule-names";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { Token } from "@/components/ui/token";
import { createRule, updateRule } from "@/lib/api";
import { getAllowlist, setAllowlist } from "@/lib/api-settings";
import { byteToCharOffsets } from "@/lib/offsets";
import { coerceLabel, toCharMatches } from "@/lib/tester";
import type { Rule, TestMatch, TestNeedContext, TestWhy } from "@/lib/types";
import { errorMessage } from "@/lib/utils";

interface ExplainPanelProps {
  text: string;
  matches: readonly TestMatch[];
  needsContext: readonly TestNeedContext[];
  rules: readonly Rule[];
  resolveName: NameResolver;
}

function explainMatchReason(why: TestWhy | undefined): string {
  if (why?.tier === "T1" && why.keyword) {
    const dist = why.distance ?? 0;
    return `Accepted because "${why.keyword}" is ${dist} ${dist === 1 ? "character" : "characters"} nearby`;
  }
  if (why?.tier === "T2" && why.keyword) {
    return `Accepted because field name is "${why.keyword}"`;
  }
  return "Accepted by format or checksum (no keyword needed)";
}

// Explain panel for the Playground (eu07b): uses semantic lists (not <table>) so the existing
// MatchesTable and timing table queries stay clean. Only calls allowlist/rules APIs on click.
export function ExplainPanel({ text, matches, needsContext, rules, resolveName }: ExplainPanelProps) {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const matchRows = useMemo(() => toCharMatches(text, matches), [text, matches]);
  const skippedRows = useMemo(() => {
    if (needsContext.length === 0) return [];
    const offsets = byteToCharOffsets(text, needsContext);
    return needsContext.map((item, i) => ({
      ...item,
      snippet: text.slice(offsets[i].start, offsets[i].end),
    }));
  }, [text, needsContext]);

  const addToAllowlist = async (value: string, key: string) => {
    const entry = value.trim();
    if (!entry) return;
    setBusyKey(key);
    setError(null);
    setStatus(null);
    try {
      const current = await getAllowlist();
      const exists = current.entries.some((e) => e.toLowerCase() === entry.toLowerCase());
      if (exists) {
        setStatus(`"${entry}" is already on the allow list.`);
      } else {
        await setAllowlist([...current.entries, entry]);
        setStatus(`Added "${entry}" to the allow list.`);
      }
    } catch (err: unknown) {
      setError(errorMessage(err));
    } finally {
      setBusyKey(null);
    }
  };

  const addKeywordRule = async (keyword: string, ruleName: string, key: string) => {
    const kw = keyword.trim();
    if (!kw) return;
    setBusyKey(key);
    setError(null);
    setStatus(null);
    try {
      const ruleInfo = rules.find((r) => r.name === ruleName || r.pattern === ruleName);
      const label = coerceLabel(ruleInfo?.label || "CUSTOM") || "CUSTOM";
      const targetName = `Keyword ${kw}`.slice(0, 80);
      const existing = rules.find((r) => r.kind === "keyword" && r.name.toLowerCase() === targetName.toLowerCase());
      if (existing) {
        const lines = existing.pattern
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        if (!lines.some((l) => l.toLowerCase() === kw.toLowerCase())) {
          await updateRule(existing.id, { pattern: [...lines, kw].join("\n") });
        }
        setStatus(`Updated custom keyword rule "${existing.name}" with "${kw}".`);
      } else {
        await createRule({
          name: targetName,
          kind: "keyword",
          pattern: kw,
          label,
          enabled: true,
        });
        setStatus(`Created custom keyword rule "${targetName}".`);
      }
    } catch (err: unknown) {
      setError(errorMessage(err));
    } finally {
      setBusyKey(null);
    }
  };

  if (matchRows.length === 0 && skippedRows.length === 0) return null;

  return (
    <Panel
      title="Explain"
      subtitle="Why each value was accepted, and which candidates were skipped because they need a keyword nearby."
    >
      <div className="flex flex-col gap-4">
        {status && (
          <p role="status" className="rounded-md border border-safe/40 bg-safe/10 px-3 py-2 text-xs text-safe">
            {status}
          </p>
        )}
        {error && (
          <p role="alert" className="rounded-md border border-raw/40 bg-raw/10 px-3 py-2 text-xs text-raw">
            {error}
          </p>
        )}

        {matchRows.length > 0 && (
          <section aria-label="Why matches were accepted" className="grid gap-2">
            <h3 className="text-sm font-medium">Why matches were accepted</h3>
            <ul className="grid gap-2">
              {matchRows.map((m) => {
                const shown = resolveName(m.rule_name);
                const allowKey = `allow-match-${m.index}`;
                return (
                  <li
                    key={m.index}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-glass px-3 py-2 text-xs"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <Token>{m.placeholder}</Token>
                      <Badge variant="outline">{m.why?.tier ?? "T0"}</Badge>
                      <span className="font-medium text-foreground" title={shown.title}>
                        {shown.text}
                      </span>
                      <span className="text-text-2">{explainMatchReason(m.why)}</span>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Add ${m.value} to allow list`}
                      disabled={busyKey !== null}
                      onClick={() => void addToAllowlist(m.value, allowKey)}
                    >
                      Add to allow list
                    </Button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {skippedRows.length > 0 && (
          <section aria-label="Skipped: needs a keyword nearby" className="grid gap-2">
            <h3 className="text-sm font-medium text-warning">Skipped: needs a keyword nearby</h3>
            <ul className="grid gap-2">
              {skippedRows.map((n, i) => {
                const shown = resolveName(n.rule_name);
                const kw = n.keywords[0] ?? "";
                const allowKey = `allow-skip-${i}`;
                const kwKey = `kw-skip-${i}`;
                return (
                  <li
                    key={`${n.rule_name}-${n.start}-${i}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/30 bg-warning/5 px-3 py-2 text-xs"
                  >
                    <div className="grid min-w-0 gap-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="font-mono font-medium text-foreground">{n.snippet}</code>
                        <span className="text-text-2" title={shown.title}>
                          {shown.text}
                        </span>
                      </div>
                      {n.keywords.length > 0 && (
                        <p className="text-text-3">
                          Keywords that would accept it: {n.keywords.slice(0, 6).join(", ")}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {kw !== "" && (
                        <Button
                          size="sm"
                          variant="outline"
                          aria-label={`Add "${kw}" to custom rule`}
                          disabled={busyKey !== null}
                          onClick={() => void addKeywordRule(kw, n.rule_name, kwKey)}
                        >
                          {`Add "${kw}" to custom rule`}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Add ${n.snippet} to allow list`}
                        disabled={busyKey !== null}
                        onClick={() => void addToAllowlist(n.snippet, allowKey)}
                      >
                        Add to allow list
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </Panel>
  );
}
