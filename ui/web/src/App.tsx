import { Route, Routes } from "react-router-dom";
import { AppShell } from "@/components/layout/app-shell";
import { ClientsPage } from "@/pages/ClientsPage";
import { DashboardPage } from "@/pages/DashboardPage";
import { DebugPage } from "@/pages/DebugPage";
import { DocsPage } from "@/pages/DocsPage";
import { LogPage } from "@/pages/LogPage";
import { NotFoundPage } from "@/pages/NotFoundPage";
import { RuleSetsPage } from "@/pages/RuleSetsPage";
import { RulesPage } from "@/pages/RulesPage";
import { TesterPage } from "@/pages/TesterPage";
import { UsersPage } from "@/pages/UsersPage";
import { VersionPage } from "@/pages/VersionPage";

// Routes only; the router (BrowserRouter in main.tsx, MemoryRouter in tests) is supplied by the caller.
export default function App() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<DashboardPage />} />
        <Route path="tester" element={<TesterPage />} />
        <Route path="rules" element={<RulesPage />} />
        <Route path="rule-sets" element={<RuleSetsPage />} />
        <Route path="log" element={<LogPage />} />
        <Route path="debug" element={<DebugPage />} />
        <Route path="clients" element={<ClientsPage />} />
        <Route path="users" element={<UsersPage />} />
        <Route path="docs" element={<DocsPage />} />
        <Route path="docs/:name" element={<DocsPage />} />
        <Route path="version" element={<VersionPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
