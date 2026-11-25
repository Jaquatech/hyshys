import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { AppShell } from "@/components/layout/app-shell";
import { ClientsPage } from "@/pages/ClientsPage";
import { ConnectPage } from "@/pages/ConnectPage";
import { DashboardPage } from "@/pages/DashboardPage";
import { DebugPage } from "@/pages/DebugPage";
import { DocsPage } from "@/pages/DocsPage";
import { LogPage } from "@/pages/LogPage";
import { NotFoundPage } from "@/pages/NotFoundPage";
import { RelayRoutesPage } from "@/pages/RelayRoutesPage";
import { RuleSetsPage } from "@/pages/RuleSetsPage";
import { RulesPage } from "@/pages/RulesPage";
import { TesterPage } from "@/pages/TesterPage";
import { UsersPage } from "@/pages/UsersPage";
import { VersionPage } from "@/pages/VersionPage";
import { REDIRECTS } from "@/lib/nav";

// An old path moves to its new name and keeps the query string, so bookmarked filters still work.
function Redirect({ to }: { to: string }) {
  const { search, hash } = useLocation();
  return <Navigate to={{ pathname: to, search, hash }} replace />;
}

// Routes only; the router (BrowserRouter in main.tsx, MemoryRouter in tests) is supplied by the caller.
export default function App() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<DashboardPage />} />
        <Route path="traffic" element={<LogPage />} />
        <Route path="playground" element={<TesterPage />} />
        <Route path="inspector" element={<DebugPage />} />
        <Route path="rules" element={<RulesPage />} />
        <Route path="rule-sets" element={<RuleSetsPage />} />
        <Route path="routes" element={<RelayRoutesPage />} />
        <Route path="clients" element={<ClientsPage />} />
        <Route path="connect" element={<ConnectPage />} />
        <Route path="users" element={<UsersPage />} />
        <Route path="docs" element={<DocsPage />} />
        <Route path="docs/:name" element={<DocsPage />} />
        <Route path="version" element={<VersionPage />} />
        {Object.entries(REDIRECTS).map(([from, to]) => (
          <Route key={from} path={from.slice(1)} element={<Redirect to={to} />} />
        ))}
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
