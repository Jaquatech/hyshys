import {
  BookOpen,
  Bug,
  FlaskConical,
  Info,
  Layers,
  LayoutDashboard,
  ListChecks,
  type LucideIcon,
  Plug,
  Route,
  ScrollText,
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
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

// Sidebar groups and their order (spec section 3). The Version entry becomes System in ui06.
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
      { to: "/playground", label: "Playground", icon: FlaskConical },
      { to: "/inspector", label: "Inspector", icon: Bug },
      { to: "/routes", label: "Relay routes", icon: Route, soon: true },
    ],
  },
  {
    label: "Platform",
    items: [
      { to: "/clients", label: "Clients", icon: Users, count: "clients" },
      { to: "/connect", label: "Connect a client", icon: Plug },
      { to: "/users", label: "Users", icon: UserCog },
      { to: "/version", label: "Version", icon: Info },
      { to: "/docs", label: "Docs", icon: BookOpen },
    ],
  },
];

export const ALL_NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

// Old paths that keep working as redirects (bookmarks). /version stays a page until ui06 renames it to System.
export const REDIRECTS: Record<string, string> = {
  "/log": "/traffic",
  "/tester": "/playground",
  "/debug": "/inspector",
};
