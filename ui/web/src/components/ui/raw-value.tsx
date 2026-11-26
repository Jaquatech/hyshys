import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

// A real value with a coral underline. Use it only where raw text is legitimately shown (Playground, Inspector).
export function RawValue({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      data-kind="raw"
      className={cn("underline decoration-raw decoration-2 underline-offset-[3px]", className)}
      {...props}
    />
  );
}
