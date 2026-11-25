import { NavLink, Outlet, useLocation } from "react-router-dom";
import { AccountMenu } from "@/components/auth/AccountMenu";
import { SetupBanner } from "@/components/auth/SetupBanner";
import { HealthIndicator } from "@/components/health-indicator";
import { VersionFooter } from "@/components/layout/version-footer";
import { NAV_ITEMS, PLATFORM_NAV_ITEMS, type NavItem } from "@/lib/nav";
import { cn } from "@/lib/utils";

// Pages that fill the window height from lg up (their own panels scroll). Other pages scroll with the window.
const FULL_HEIGHT_PATHS: readonly string[] = ["/tester"];

const linkClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    "flex items-center gap-3 rounded-md px-2.5 py-2 text-sm font-medium transition-colors",
    isActive ? "bg-primary/15 text-primary" : "text-muted-foreground hover:bg-accent hover:text-foreground",
  );

// One sidebar entry: an icon always, the label from md up. The aria-label and title keep the name when
// only the icon shows.
function SideLink({ item }: { item: NavItem }) {
  const { to, label, icon: Icon } = item;
  return (
    <NavLink to={to} end={to === "/"} aria-label={label} title={label} className={linkClass}>
      <Icon className="size-5 shrink-0" aria-hidden="true" />
      <span className="hidden md:inline">{label}</span>
    </NavLink>
  );
}

// Sidebar (icons only below 768 px) plus the content area. The header shows the current section.
export function AppShell() {
  const { pathname } = useLocation();
  // A nested page (/docs/<name>) shows the section of its parent entry.
  const section =
    [...NAV_ITEMS, ...PLATFORM_NAV_ITEMS].find((item) => pathname === item.to || pathname.startsWith(`${item.to}/`))
      ?.label ?? "Not found";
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
          {NAV_ITEMS.map((item) => (
            <SideLink key={item.to} item={item} />
          ))}
        </nav>

        <nav
          aria-label="Platform settings"
          className="flex flex-col gap-1 border-t border-border px-2 pt-3 pb-2"
        >
          <div className="hidden px-2.5 pb-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase md:block">
            Platform settings
          </div>
          {PLATFORM_NAV_ITEMS.map((item) => (
            <SideLink key={item.to} item={item} />
          ))}
        </nav>

        <div className="flex flex-col gap-2 border-t border-border p-3">
          <AccountMenu />
          <HealthIndicator />
          <VersionFooter />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <SetupBanner />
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
