import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";

interface ComingSoonPageProps {
  title: string;
  children: ReactNode;
}

// Placeholder for a platform settings page: its name, a "Coming soon" badge and one paragraph on what it will do.
// It makes no API calls.
export function ComingSoonPage({ title, children }: ComingSoonPageProps) {
  return (
    <Card className="max-w-2xl">
      <CardHeader className="flex flex-row flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">{title}</h1>
        <Badge variant="outline">Coming soon</Badge>
      </CardHeader>
      <CardContent>
        <p className="text-muted-foreground">{children}</p>
      </CardContent>
    </Card>
  );
}
