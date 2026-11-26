import { Link, useParams, useSearchParams } from "react-router-dom";
import { tabFromParam, tabParam } from "@/components/docs/docs-model";
import { HistoryTab } from "@/components/docs/HistoryTab";
import { SystemTab } from "@/components/docs/SystemTab";
import { Markdown } from "@/components/platform/markdown";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { getChangelog, getDoc, listDocs } from "@/lib/api-docs";
import { useLoad } from "@/lib/use-load";
import { useVersion } from "@/lib/use-version";

const DEFAULT_DOC = "readme";

// The documents: the list on the left (README first), the selected one on the right. The selection is the URL:
// /docs is README, /docs/<name> is the document named <name> in /api/docs.
function DocumentationTab({ name }: { name: string }) {
  const docs = useLoad(listDocs, "docs-list");
  const doc = useLoad(() => getDoc(name), name);
  const docNames = (docs.data ?? []).map((d) => d.name);

  return (
    <div className="grid min-w-0 gap-6 lg:grid-cols-[14rem_minmax(0,1fr)]">
      <nav aria-label="Documents" className="min-w-0">
        {docs.loading && <p className="text-sm text-muted-foreground">Loading documents…</p>}
        {docs.error !== null && (
          <p role="alert" className="text-sm text-destructive">
            Could not load the document list: {docs.error}
          </p>
        )}
        <ul className="flex flex-col gap-1">
          {(docs.data ?? []).map((d) => {
            const active = d.name === name;
            return (
              <li key={d.name}>
                <Link
                  to={`/docs/${d.name}`}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "block truncate rounded-md px-3 py-2 text-sm transition-colors",
                    active
                      ? "bg-accent text-primary"
                      : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                  )}
                  title={d.title}
                >
                  {d.title}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <Card className="min-w-0">
        <CardContent className="min-w-0 p-6">
          {doc.loading && <p className="text-muted-foreground">Loading document…</p>}
          {doc.error !== null && (
            <p role="alert" className="text-destructive">
              Could not load this document: {doc.error}
            </p>
          )}
          {doc.data !== undefined && <Markdown docNames={docNames}>{doc.data.markdown}</Markdown>}
        </CardContent>
      </Card>
    </div>
  );
}

// The changelog as release notes; the running release (from the UI's version) gets a badge.
function HistoryPanel() {
  const version = useVersion();
  const changelog = useLoad(getChangelog, "changelog");
  return (
    <>
      {changelog.loading && <p className="text-muted-foreground">Loading the changelog…</p>}
      {changelog.error !== null && (
        <p role="alert" className="text-destructive">
          Could not load the changelog: {changelog.error}
        </p>
      )}
      {changelog.data !== undefined && (
        <HistoryTab markdown={changelog.data.markdown} runningVersion={version.data?.ui.version} />
      )}
    </>
  );
}

function SystemPanel() {
  const version = useVersion();
  return (
    <>
      {version.loading && <p className="text-muted-foreground">Loading versions…</p>}
      {version.error !== null && (
        <p role="alert" className="text-destructive">
          Could not load the versions: {version.error}
        </p>
      )}
      <SystemTab info={version.data} />
    </>
  );
}

// Docs: three tabs. Documentation (the default), Version history and System information. The tab is in the URL as
// ?tab=history or ?tab=system; /docs/<name> keeps working and opens that document.
export function DocsPage() {
  const { name: param } = useParams<{ name: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = tabFromParam(searchParams.get("tab"));

  const selectTab = (value: string) => {
    const next = new URLSearchParams(searchParams);
    const wanted = tabParam(tabFromParam(value));
    if (wanted === null) next.delete("tab");
    else next.set("tab", wanted);
    setSearchParams(next);
  };

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Docs"
        purpose="Documentation, the release history and how this installation is set up."
      />
      <Tabs value={tab} onValueChange={selectTab} className="min-w-0">
        <TabsList>
          <TabsTrigger value="docs">Documentation</TabsTrigger>
          <TabsTrigger value="history">Version history</TabsTrigger>
          <TabsTrigger value="system">System information</TabsTrigger>
        </TabsList>
        <TabsContent value="docs" className="min-w-0">
          <DocumentationTab name={param ?? DEFAULT_DOC} />
        </TabsContent>
        <TabsContent value="history" className="min-w-0">
          <HistoryPanel />
        </TabsContent>
        <TabsContent value="system" className="min-w-0">
          <SystemPanel />
        </TabsContent>
      </Tabs>
    </div>
  );
}
