import { ApiError } from "@/lib/api";

export type DpoReportFormat = "md" | "csv" | "json";

export async function downloadDpoReport(format: DpoReportFormat, hours: number): Promise<void> {
  const to = new Date();
  const from = new Date(to.getTime() - Math.max(1, hours) * 3_600_000);
  const qs = new URLSearchParams({
    from: from.toISOString(),
    to: to.toISOString(),
    format,
  });
  const res = await fetch(`/api/reports/dpo?${qs.toString()}`, {
    method: "GET",
    credentials: "same-origin",
  });
  if (!res.ok) {
    let message = res.statusText || "Could not download report";
    try {
      const body = (await res.json()) as { error?: unknown };
      if (typeof body.error === "string" && body.error !== "") message = body.error;
    } catch {
      // ignore non-JSON error bodies
    }
    throw new ApiError(res.status, message);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `hyshys-dpo-report.${format}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
