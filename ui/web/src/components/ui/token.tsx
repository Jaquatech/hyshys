import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

// The frosted placeholder chip, for example <EMAIL_1>. `children` is the placeholder text.
export function Token({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      data-kind="token"
      className={cn(
        "inline-flex items-center rounded-md border border-line-2 bg-hush/15 px-1.5 font-mono text-[12.5px] text-hush backdrop-blur-sm",
        className,
      )}
      {...props}
    />
  );
}
