import { NavLink, Outlet, useLocation } from "react-router-dom";
import { HealthIndicator } from "@/components/health-indicator";
import { NAV_ITEMS } from "@/lib/nav";
import { cn } from "@/lib/utils";

// Pages that fill the window height from lg up (their own panels scroll). Other pages scroll with the window.
const FULL_HEIGHT_PATHS: readonly string[] = ["/tester"];

// Sidebar (icons only below 768 px) plus the content area. The header shows the current section.
export function AppShell() {
  const { pathname } = useLocation();
  const section = NAV_ITEMS.find((item) => item.to === pathname)?.label ?? "Not found";
  const fillHeight = FULL_HEIGHT_PATHS.includes(pathname);

  return (
    <div className={cn("flex min-h-screen", fillHeight && "lg:h-dvh")}>
      <aside className="sticky top-0 flex h-screen w-14 shrink-0 flex-col border-r border-border bg-card/80 md:w-56">
        <div className="px-3 py-5 md:px-5">
          <div className="text-lg font-semibold text-primary">
            <span className="md:hidden">H</span>
            <span className="hidden md:inline">HysHys</span>
          </div>
          <div className="hidden text-xs text-muted-foreground md:block">hush hush</div>
        </div>

        <nav aria-label="Main" className="flex flex-1 flex-col gap-1 px-2">
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === "/"}
              aria-label={label}
              title={label}
              className={({ isActive }) =>
                cn(
                  "flex items-center gap-3 rounded-md px-2.5 py-2 text-sm font-medium transition-colors",
                  isActive
                    ? "bg-primary/15 text-primary"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground",
                )
              }
            >
              <Icon className="size-5 shrink-0" aria-hidden="true" />
              <span className="hidden md:inline">{label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="border-t border-border p-3">
          <HealthIndicator />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="border-b border-border px-6 py-4">
          <div data-testid="page-section" className="text-sm font-medium text-muted-foreground">
            {section}
          </div>
        </header>
        <main className={cn("min-w-0 flex-1 p-6", fillHeight && "flex min-h-0 flex-col")}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
