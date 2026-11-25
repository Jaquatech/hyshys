import { Link, useParams } from "react-router-dom";
import { Markdown } from "@/components/platform/markdown";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { cn } from "@/lib/utils";
import { getDoc, listDocs } from "@/lib/api-docs";
import { useLoad } from "@/lib/use-load";

const DEFAULT_DOC = "readme";

// Documentation: the list of documents on the left (README first), the selected one on the right. The selection
// is the URL: /docs is README, /docs/<name> is the document named <name> in /api/docs.
export function DocsPage() {
  const { name: param } = useParams<{ name: string }>();
  const name = param ?? DEFAULT_DOC;
  const docs = useLoad(listDocs, "docs-list");
  const doc = useLoad(() => getDoc(name), name);
  const docNames = (docs.data ?? []).map((d) => d.name);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="Docs"
        purpose="README, API keys, rule sets, performance and model test results, rendered from the repository."
      />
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
    </div>
  );
}
