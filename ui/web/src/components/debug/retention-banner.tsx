import { useEffect, useState } from "react";
import { getVersion } from "@/lib/api-docs";
import { DEFAULT_RETENTION_HOURS, debugRetentionHours, retentionText } from "@/lib/log";

// The amber bar at the top of the Inspector. The retention comes from the `system` block of /api/version when the
// admin API has one; until then, and when the call fails, it says 24 hours.
export function RetentionBanner() {
  const [hours, setHours] = useState(DEFAULT_RETENTION_HOURS);

  useEffect(() => {
    let current = true;
    getVersion().then(
      (version) => {
        if (current) setHours(debugRetentionHours(version));
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, []);

  return (
    <div
      role="note"
      className="flex items-center gap-3 rounded-xl border border-warning/35 bg-warning/[0.07] px-4 py-3 text-[13.5px] text-warning"
    >
      <p>
        <b>Contains real prompt text.</b> Dry runs keep the original text so you can compare. They are deleted
        automatically after {retentionText(hours)}.
      </p>
    </div>
  );
}
