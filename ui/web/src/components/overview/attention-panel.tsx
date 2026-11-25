import { Link } from "react-router-dom";
import { Panel } from "@/components/ui/panel";
import { buttonVariants } from "@/components/ui/button";
import { type AttentionItem, type AttentionTone } from "@/lib/overview";
import { cn } from "@/lib/utils";

// Icon text and colours per tone. The icon is a letter, so the tone is never colour only.
const TONE: Record<AttentionTone, { mark: string; box: string }> = {
  warn: { mark: "!", box: "bg-warn/15 text-warn" },
  bad: { mark: "×", box: "bg-raw/15 text-raw" },
  info: { mark: "i", box: "bg-hush/15 text-hush" },
};

// "Needs attention": the items come from lib/overview.ts buildAttention; each one links to the page that fixes it.
export function AttentionPanel({ items }: { items: AttentionItem[] }) {
  return (
    <Panel
      title="Needs attention"
      subtitle="Things that change what leaves this machine, or that fail."
      className="h-full min-w-0 lg:col-span-6"
    >
      {items.length === 0 ? (
        <p className="text-sm text-text-2">Nothing needs your attention.</p>
      ) : (
        <ul>
          {items.map((item) => (
            <li key={item.id} className="flex gap-3 border-b border-line py-[11px] last:border-0">
              <span
                aria-hidden="true"
                className={cn("grid size-[30px] flex-none place-items-center rounded-[9px]", TONE[item.tone].box)}
              >
                {TONE[item.tone].mark}
              </span>
              <div className="min-w-0">
                <b className="block font-medium">{item.title}</b>
                <span className="text-[13px] text-text-2">{item.detail}</span>
              </div>
              <Link
                to={item.to}
                className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "ml-auto self-center")}
                aria-label={`${item.action}: ${item.title}`}
              >
                {item.action}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
