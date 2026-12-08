import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { AccountMenu } from "@/components/auth/AccountMenu";
import { SetupBanner } from "@/components/auth/SetupBanner";
import { HealthIndicator } from "@/components/health-indicator";
import { TopBar } from "@/components/layout/top-bar";
import { VersionFooter } from "@/components/layout/version-footer";
import { listRules } from "@/lib/api";
import { listRuleSets } from "@/lib/api-rule-sets";
import { listClientKeys } from "@/lib/api-client-keys";
import { CONFIG_APPLIED_EVENT } from "@/lib/api-config";
import { useCanWrite } from "@/components/auth/auth-context";
import { NAV_GROUPS, visibleNavItems, type NavCount, type NavItem } from "@/lib/nav";
import { cn } from "@/lib/utils";

// Pages that fill the window height from lg up (their own panels scroll). Other pages scroll with the window.
const FULL_HEIGHT_PATHS: readonly string[] = ["/playground"];

type Counts = Partial<Record<NavCount, number>>;

// Counts next to Rules, Rule sets and Clients. Loaded once; a failed call just leaves that count out.
function useNavCounts(): Counts {
  const [counts, setCounts] = useState<Counts>({});
  useEffect(() => {
    let live = true;
    const size = (key: NavCount, load: () => Promise<unknown>) =>
      load().then(
        (list) => {
          if (live && Array.isArray(list)) setCounts((c) => ({ ...c, [key]: list.length }));
        },
        () => undefined,
      );
    const loadAll = () => {
      void size("rules", listRules);
      void size("ruleSets", listRuleSets);
      void size("clients", listClientKeys);
    };
    loadAll();
    // A configuration import changes all three.
    window.addEventListener(CONFIG_APPLIED_EVENT, loadAll);
    return () => {
      live = false;
      window.removeEventListener(CONFIG_APPLIED_EVENT, loadAll);
    };
  }, []);
  return counts;
}

const linkClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    "flex items-center gap-[11px] rounded-lg px-2.5 py-2 text-sm transition-colors",
    isActive
      ? "bg-gradient-to-r from-hush/20 to-hush/5 text-foreground shadow-[inset_2px_0_0_var(--hush)]"
      : "text-text-2 hover:bg-glass-2 hover:text-foreground",
  );

// One sidebar entry: an icon always, the label from lg up. The aria-label and title keep the name when only the
// icon shows.
function SideLink({ item, count }: { item: NavItem; count: number | undefined }) {
  const { to, label, icon: Icon, soon } = item;
  return (
    <NavLink to={to} end={to === "/"} aria-label={label} title={label} className={linkClass}>
      <Icon className="size-[18px] shrink-0 opacity-85" aria-hidden="true" />
      <span className="hidden lg:inline">{label}</span>
      {soon && (
        <span className="ml-auto hidden rounded-full border border-line px-[7px] text-[11px] text-text-3 lg:inline">Soon</span>
      )}
      {count !== undefined && <span className="ml-auto hidden text-xs text-text-3 lg:inline">{count}</span>}
    </NavLink>
  );
}

// Sidebar (icons only below 1024 px), then the sticky top bar and the page. Pages carry their own PageHeader.
export function AppShell() {
  const { pathname } = useLocation();
  const counts = useNavCounts();
  const canWrite = useCanWrite();
  const fillHeight = FULL_HEIGHT_PATHS.includes(pathname);

  return (
    <div className={cn("flex min-h-screen", fillHeight && "lg:h-dvh")}>
      <aside className="sticky top-0 flex h-screen w-[72px] shrink-0 flex-col overflow-y-auto border-r border-line bg-gradient-to-b from-ink-2/75 to-ink/60 p-3 backdrop-blur-xl lg:w-[244px] lg:p-3.5">
        <div className="flex items-center gap-[11px] px-0 pb-5 lg:px-2">
          <img
            src="/hyshys-icon-128.png"
            alt=""
            width={48}
            height={48}
            className="size-12 shrink-0 rounded-[14px]"
          />
          <div className="hidden lg:block">
            <div className="text-[19px] font-semibold tracking-[-0.01em]">HysHys</div>
            <div className="-mt-0.5 text-xs text-text-3">hush hush</div>
          </div>
        </div>

        {NAV_GROUPS.map((group) => (
          <nav key={group.label} aria-label={group.label} className="mt-2.5 flex flex-col gap-0.5">
            <h6 className="mx-2.5 mt-3 mb-1.5 hidden text-xs font-medium text-text-3 lg:block">{group.label}</h6>
            {visibleNavItems(group.items, canWrite).map((item) => (
              <SideLink key={item.to} item={item} count={item.count ? counts[item.count] : undefined} />
            ))}
          </nav>
        ))}

        <div className="mt-auto flex flex-col gap-2 border-t border-line pt-3">
          <AccountMenu />
          <HealthIndicator />
          <VersionFooter />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <SetupBanner />
        <TopBar />
        <main className={cn("min-w-0 flex-1 p-4 md:p-7", fillHeight && "flex min-h-0 flex-col")}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
