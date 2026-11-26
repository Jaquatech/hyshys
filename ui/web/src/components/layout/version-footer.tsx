import { Link } from "react-router-dom";
import { useVersion, versionsDiffer } from "@/lib/use-version";

const UNKNOWN = "unknown";
const MISMATCH = "Admin UI and proxy report different versions";

// A line under the health indicator: "v<version> · <commit>", linking to the version history. It shows nothing while
// the version is loading or when it cannot be loaded, and it is hidden below 768 px. An amber dot warns when the
// proxy answers with another version than the admin UI.
export function VersionFooter() {
  const { data: info } = useVersion();
  if (info?.ui === undefined) return null;

  const { ui, proxy } = info;
  const commit = ui.commit !== UNKNOWN && ui.commit !== "" ? ` · ${ui.commit}` : "";
  const label = `v${ui.version}${commit}`;

  return (
    <div className="hidden items-center gap-2 text-xs text-muted-foreground md:flex">
      <Link to="/docs?tab=history"className="min-w-0 truncate hover:text-foreground">
        {label}
      </Link>
      {versionsDiffer(ui, proxy) && (
        <span role="img" aria-label={MISMATCH} title={MISMATCH} className="size-2 shrink-0 rounded-full bg-warning" />
      )}
    </div>
  );
}
