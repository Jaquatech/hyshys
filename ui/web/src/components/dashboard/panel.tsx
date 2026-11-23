import type { ReactNode } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Refreshing } from "./use-refresh";

// Counts use an explicit locale so the text is the same on every machine ("1,234").
export const formatCount = (n: number): string => n.toLocaleString("en-US");

// A card with a title and an optional control on the right.
export function Panel({
  title,
  action,
  className,
  children,
}: {
  title: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Card className={className}>
      <CardHeader className="flex-row items-center justify-between gap-3 space-y-0">
        <CardTitle>{title}</CardTitle>
        {action}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

// Loading, error and empty states for one endpoint. Renders the children only when there is data to show.
export function Body<T>({
  state,
  isEmpty,
  emptyText,
  children,
}: {
  state: Refreshing<T>;
  isEmpty: (data: T) => boolean;
  emptyText: string;
  children: (data: T) => ReactNode;
}) {
  if (state.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {state.error.message}
      </p>
    );
  }
  if (state.data === undefined) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (isEmpty(state.data)) return <p className="text-sm text-muted-foreground">{emptyText}</p>;
  return <>{children(state.data)}</>;
}
