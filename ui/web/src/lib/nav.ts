import { Bug, FlaskConical, Layers, LayoutDashboard, ListChecks, type LucideIcon, ScrollText } from "lucide-react";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
}

// Sidebar order. Each path has a placeholder page in src/pages until its task lands.
export const NAV_ITEMS: NavItem[] = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard },
  { to: "/log", label: "Log", icon: ScrollText },
  { to: "/rule-sets", label: "Rule sets", icon: Layers },
  { to: "/rules", label: "Rules", icon: ListChecks },
  { to: "/tester", label: "Tester", icon: FlaskConical },
  { to: "/debug", label: "Debug", icon: Bug },
];
