import * as React from "react";
import { cn } from "@/lib/utils";

interface PanelProps extends Omit<React.HTMLAttributes<HTMLElement>, "title"> {
  title?: React.ReactNode;
  // One sentence of context under the title.
  subtitle?: React.ReactNode;
  // Right-hand side of the header (buttons, a select).
  actions?: React.ReactNode;
}

// The frosted-glass surface (replaces Card for new views): optional title, subtitle and header actions, then the body.
export const Panel = React.forwardRef<HTMLElement, PanelProps>(
  ({ title, subtitle, actions, className, children, ...props }, ref) => (
    <section ref={ref} className={cn("glass-panel rounded-xl p-4 text-card-foreground", className)} {...props}>
      {(title !== undefined || actions !== undefined) && (
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            {title !== undefined && <h2 className="text-[15px] font-semibold">{title}</h2>}
            {subtitle !== undefined && <p className="text-[12.5px] text-text-3">{subtitle}</p>}
          </div>
          {actions !== undefined && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  ),
);
Panel.displayName = "Panel";
