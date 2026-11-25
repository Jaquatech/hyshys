import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface PageHeaderProps {
  title: string;
  // One sentence: what the page is for, in terms of the user's data. Required on every page.
  purpose: string;
  actions?: ReactNode;
  className?: string;
}

// The one page title. The shell has no header of its own, so this is the page's h1.
export function PageHeader({ title, purpose, actions, className }: PageHeaderProps) {
  return (
    <div className={cn("flex shrink-0 flex-wrap items-start justify-between gap-4", className)}>
      <div className="min-w-0">
        <h1 className="text-[28px] leading-[1.15] font-semibold tracking-[-0.025em]">{title}</h1>
        <p className="mt-1.5 max-w-3xl text-sm text-text-2">{purpose}</p>
      </div>
      {actions !== undefined && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
