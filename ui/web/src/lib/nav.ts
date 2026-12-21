import {
  BookOpen,
  Bug,
  FlaskConical,
  GitBranch,
  Layers,
  LayoutDashboard,
  ListChecks,
  type LucideIcon,
  Plug,
  Route,
  ScrollText,
  Settings,
  TestTube2,
  UserCog,
  Users,
} from "lucide-react";

export type NavCount = "rules" | "ruleSets" | "clients";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  // "Soon" tag: the page exists only as a placeholder.
  soon?: boolean;
  // A count shown at the right when it is cheap to know.
  count?: NavCount;
  // Hidden for a signed-in viewer.
  adminOnly?: boolean;
}

// The items a user may see: viewers lose the admin-only ones.
export function visibleNavItems(items: NavItem[], canWrite: boolean): NavItem[] {
  return canWrite ? items : items.filter((i) => !i.adminOnly);
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

// Sidebar groups and their order (spec section 3). Version history and System information are tabs of Docs.
export const NAV_GROUPS: NavGroup[] = [
  {
    label: "Monitor",
    items: [
      { to: "/", label: "Overview", icon: LayoutDashboard },
      { to: "/traffic", label: "Traffic", icon: ScrollText },
    ],
  },
  {
    label: "Protect",
    items: [
      { to: "/rules", label: "Rules", icon: ListChecks, count: "rules" },
      { to: "/rule-sets", label: "Rule sets", icon: Layers, count: "ruleSets" },
      { to: "/playground", label: "Playground", icon: FlaskConical, adminOnly: true },
      { to: "/inspector", label: "Inspector", icon: Bug },
      { to: "/model-routing", label: "Model routing", icon: GitBranch },
      { to: "/routes", label: "Relay routes", icon: Route },
      { to: "/test-lab", label: "Test lab", icon: TestTube2 },
    ],
  },
  {
    label: "Platform",
    items: [
      { to: "/clients", label: "Clients", icon: Users, count: "clients" },
      { to: "/connect", label: "Connect a client", icon: Plug },
      { to: "/users", label: "Users", icon: UserCog },
      { to: "/settings", label: "Settings", icon: Settings, adminOnly: true },
      { to: "/docs", label: "Docs", icon: BookOpen },
    ],
  },
];

export const ALL_NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

// Old paths that keep working as redirects (bookmarks). A target may carry its own query (the Docs tab); the
// query of the old URL is kept next to it.
export const REDIRECTS: Record<string, string> = {
  "/log": "/traffic",
  "/tester": "/playground",
  "/debug": "/inspector",
  "/version": "/docs?tab=history",
  "/system": "/docs?tab=system",
};

// The redirect target joined with the query string of the old URL. The target's own parameters win.
export function redirectSearch(target: string, search: string): { pathname: string; search: string } {
  const [pathname, own = ""] = target.split("?");
  const params = new URLSearchParams(search);
  for (const [key, value] of new URLSearchParams(own)) params.set(key, value);
  const text = params.toString();
  return { pathname, search: text === "" ? "" : `?${text}` };
}
