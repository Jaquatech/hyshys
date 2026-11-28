import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Search } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { listRules } from "@/lib/api";
import { listClientKeys } from "@/lib/api-client-keys";
import { useCanWrite } from "@/components/auth/auth-context";
import { ALL_NAV_ITEMS, visibleNavItems } from "@/lib/nav";
import { cn } from "@/lib/utils";

interface Command {
  id: string;
  label: string;
  hint: string;
  to: string;
}

const pageCommands = (canWrite: boolean): Command[] =>
  visibleNavItems(ALL_NAV_ITEMS, canWrite).map((item) => ({
    id: `page:${item.to}`,
    label: item.label,
    hint: "Page",
    to: item.to,
  }));

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

// Ctrl/⌘ K: jump to any page, rule or client. Rules and clients are loaded each time the menu opens.
export function CommandMenu() {
  const navigate = useNavigate();
  const canWrite = useCanWrite();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [extra, setExtra] = useState<Command[]>([]);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    let live = true;
    Promise.allSettled([listRules(), listClientKeys()]).then(([rules, clients]) => {
      if (!live) return;
      const out: Command[] = [];
      if (rules.status === "fulfilled" && Array.isArray(rules.value)) {
        for (const r of rules.value) out.push({ id: `rule:${r.id}`, label: r.name, hint: "Rule", to: `/rules?rule=${r.id}` });
      }
      if (clients.status === "fulfilled" && Array.isArray(clients.value)) {
        for (const c of clients.value) out.push({ id: `client:${c.name}`, label: c.name, hint: "Client", to: "/clients" });
      }
      setExtra(out);
    });
    return () => {
      live = false;
    };
  }, [open]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = [...pageCommands(canWrite), ...extra];
    return q === "" ? all : all.filter((c) => c.label.toLowerCase().includes(q));
  }, [query, extra, canWrite]);

  const go = (c: Command) => {
    setOpen(false);
    navigate(c.to);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const c = results[Math.min(active, results.length - 1)];
      if (c !== undefined) go(c);
    }
  };

  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Trigger asChild>
        <button
          type="button"
          aria-label="Search and commands"
          className="flex h-[34px] w-full items-center gap-2 rounded-[10px] border border-line bg-black/20 px-3 text-sm whitespace-nowrap text-text-3 hover:border-line-2"
        >
          <Search className="size-4 shrink-0" aria-hidden="true" />
          <span className="hidden truncate sm:inline">Search pages, rules, clients</span>
          <kbd className="ml-auto rounded-[5px] border border-line-2 px-1.5 font-sans text-[11px]">
            {isMac ? "⌘ K" : "Ctrl K"}
          </kbd>
        </button>
      </DialogPrimitive.Trigger>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed top-[15vh] left-1/2 z-50 w-[min(560px,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-xl border border-line-2 bg-ink-2 shadow-lg focus:outline-none"
        >
          <DialogPrimitive.Title className="sr-only">Search and commands</DialogPrimitive.Title>
          <div className="flex items-center gap-2 border-b border-line px-4">
            <Search className="size-4 shrink-0 text-text-3" aria-hidden="true" />
            <input
              autoFocus
              role="combobox"
              aria-expanded="true"
              aria-controls="command-list"
              aria-label="Search pages, rules, clients"
              placeholder="Search pages, rules, clients"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={onKeyDown}
              className="h-12 w-full bg-transparent text-sm text-foreground outline-none placeholder:text-text-3"
            />
          </div>
          <ul id="command-list" role="listbox" aria-label="Results" className="max-h-80 overflow-y-auto p-2">
            {results.length === 0 && <li className="px-3 py-6 text-center text-sm text-text-3">Nothing found.</li>}
            {results.map((c, i) => (
              <li
                key={c.id}
                role="option"
                aria-selected={i === active}
                onMouseMove={() => setActive(i)}
                onClick={() => go(c)}
                className={cn(
                  "flex cursor-pointer items-center justify-between rounded-md px-3 py-2 text-sm text-text-2",
                  i === active && "bg-hush/15 text-foreground",
                )}
              >
                <span className="truncate">{c.label}</span>
                <span className="ml-3 shrink-0 text-xs text-text-3">{c.hint}</span>
              </li>
            ))}
          </ul>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
