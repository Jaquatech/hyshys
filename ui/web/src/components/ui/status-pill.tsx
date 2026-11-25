import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type PillTone = "ok" | "warn" | "bad" | "idle";

const DOT: Record<PillTone, string> = {
  ok: "bg-safe",
  warn: "bg-warn",
  bad: "bg-raw",
  idle: "bg-text-3",
};

interface StatusPillProps extends Omit<HTMLAttributes<HTMLSpanElement>, "children"> {
  tone: PillTone;
  children: ReactNode;
}

// A dot plus a word: status is never colour only.
export function StatusPill({ tone, className, children, ...props }: StatusPillProps) {
  return (
    <span
      className={cn(
        "inline-flex h-[30px] items-center gap-[7px] rounded-full border border-line bg-glass px-[11px] text-[13px] whitespace-nowrap text-text-2",
        className,
      )}
      {...props}
    >
      <span aria-hidden="true" className={cn("size-[7px] shrink-0 rounded-full", DOT[tone])} />
      {children}
    </span>
  );
}
