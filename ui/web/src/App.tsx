import { lazy, Suspense, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { AppShell } from "@/components/layout/app-shell";
import { DashboardPage } from "@/pages/DashboardPage";
import { REDIRECTS, redirectSearch } from "@/lib/nav";

// Every page except the Dashboard loads on demand.
const ClientsPage = lazy(() => import("@/pages/ClientsPage").then((m) => ({ default: m.ClientsPage })));
const ConnectPage = lazy(() => import("@/pages/ConnectPage").then((m) => ({ default: m.ConnectPage })));
const DebugPage = lazy(() => import("@/pages/DebugPage").then((m) => ({ default: m.DebugPage })));
const DocsPage = lazy(() => import("@/pages/DocsPage").then((m) => ({ default: m.DocsPage })));
const LogPage = lazy(() => import("@/pages/LogPage").then((m) => ({ default: m.LogPage })));
const ModelRoutingPage = lazy(() => import("@/pages/ModelRoutingPage").then((m) => ({ default: m.ModelRoutingPage })));
const NotFoundPage = lazy(() => import("@/pages/NotFoundPage").then((m) => ({ default: m.NotFoundPage })));
const RelayRoutesPage = lazy(() => import("@/pages/RelayRoutesPage").then((m) => ({ default: m.RelayRoutesPage })));
const RuleSetsPage = lazy(() => import("@/pages/RuleSetsPage").then((m) => ({ default: m.RuleSetsPage })));
const RulesPage = lazy(() => import("@/pages/RulesPage").then((m) => ({ default: m.RulesPage })));
const TestLabPage = lazy(() => import("@/pages/TestLabPage").then((m) => ({ default: m.TestLabPage })));
const TesterPage = lazy(() => import("@/pages/TesterPage").then((m) => ({ default: m.TesterPage })));
const SettingsPage = lazy(() => import("@/pages/SettingsPage").then((m) => ({ default: m.SettingsPage })));
const UsersPage = lazy(() => import("@/pages/UsersPage").then((m) => ({ default: m.UsersPage })));

function PageFallback() {
  return (
    <div className="flex h-48 items-center justify-center" role="status" aria-label="Loading">
      <div className="size-6 animate-spin rounded-full border-2 border-[var(--line)] border-t-[var(--sky)]" />
    </div>
  );
}

function Lazy({ children }: { children: ReactNode }) {
  return <Suspense fallback={<PageFallback />}>{children}</Suspense>;
}

// An old path moves to its new name and keeps the query string, so bookmarked filters still work.
function Redirect({ to }: { to: string }) {
  const { search, hash } = useLocation(); // the old URL's query
  return <Navigate to={{ ...redirectSearch(to, search), hash }} replace />;
}

// Routes only; the router (BrowserRouter in main.tsx, MemoryRouter in tests) is supplied by the caller.
export default function App() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<DashboardPage />} />
        <Route path="traffic" element={<Lazy><LogPage /></Lazy>} />
        <Route path="playground" element={<Lazy><TesterPage /></Lazy>} />
        <Route path="inspector" element={<Lazy><DebugPage /></Lazy>} />
        <Route path="rules" element={<Lazy><RulesPage /></Lazy>} />
        <Route path="rule-sets" element={<Lazy><RuleSetsPage /></Lazy>} />
        <Route path="model-routing" element={<Lazy><ModelRoutingPage /></Lazy>} />
        <Route path="routes" element={<Lazy><RelayRoutesPage /></Lazy>} />
        <Route path="test-lab" element={<Lazy><TestLabPage /></Lazy>} />
        <Route path="clients" element={<Lazy><ClientsPage /></Lazy>} />
        <Route path="connect" element={<Lazy><ConnectPage /></Lazy>} />
        <Route path="users" element={<Lazy><UsersPage /></Lazy>} />
        <Route path="settings" element={<Lazy><SettingsPage /></Lazy>} />
        <Route path="docs" element={<Lazy><DocsPage /></Lazy>} />
        <Route path="docs/:name" element={<Lazy><DocsPage /></Lazy>} />
        {Object.entries(REDIRECTS).map(([from, to]) => (
          <Route key={from} path={from.slice(1)} element={<Redirect to={to} />} />
        ))}
        <Route path="*" element={<Lazy><NotFoundPage /></Lazy>} />
      </Route>
    </Routes>
  );
}
