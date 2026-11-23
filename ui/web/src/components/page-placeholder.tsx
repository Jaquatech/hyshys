import type { ReactNode } from "react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";

interface PagePlaceholderProps {
  title: string;
  children: ReactNode;
}

// Stand-in for a page that a later task fills in: its name and one sentence.
export function PagePlaceholder({ title, children }: PagePlaceholderProps) {
  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <h1 className="text-xl font-semibold">{title}</h1>
      </CardHeader>
      <CardContent>
        <p className="text-muted-foreground">{children}</p>
      </CardContent>
    </Card>
  );
}
