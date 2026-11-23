// Badge colour for an HTTP status: 2xx green, 4xx amber, 5xx red, anything else (or none) grey.
export function statusVariant(status: number | null): { variant: "default" | "warning" | "destructive" | "outline" } {
  if (status === null) return { variant: "outline" };
  if (status >= 200 && status < 300) return { variant: "default" };
  if (status >= 400 && status < 500) return { variant: "warning" };
  if (status >= 500 && status < 600) return { variant: "destructive" };
  return { variant: "outline" };
}
