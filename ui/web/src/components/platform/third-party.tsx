import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { type Licenses, type NpmPackage, getLicenses } from "@/lib/api-docs";
import { useLoad } from "@/lib/use-load";

// Packages whose name or licence contains the query (case-insensitive). An empty query keeps all of them.
export function filterPackages(packages: NpmPackage[], query: string): NpmPackage[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return packages;
  return packages.filter((pkg) => pkg.name.toLowerCase().includes(needle) || pkg.license.toLowerCase().includes(needle));
}

// The licence chips: "MIT · 310" for each licence, most common first.
function Summary({ data }: { data: Licenses }) {
  if (data.summary.length === 0) return null;
  return (
    <ul aria-label="Licence summary" className="flex flex-wrap gap-2">
      {data.summary.map((item) => (
        <li key={item.license} className="rounded-full border border-border px-2.5 py-1 text-xs">
          <span className="font-medium">{item.license}</span> · <span className="tabular-nums text-muted-foreground">{item.count}</span>
        </li>
      ))}
    </ul>
  );
}

// The full npm table and the Go module table, with a search over the npm table. Only mounted when expanded.
function PackageTables({ data }: { data: Licenses }) {
  const [query, setQuery] = useState("");
  const shown = useMemo(() => filterPackages(data.npm, query), [data.npm, query]);

  return (
    <>
      <div className="min-w-0 space-y-3">
        <h3 className="text-sm font-semibold">npm packages</h3>
        <Input
          type="search"
          aria-label="Search packages"
          placeholder="Search by name or licence"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="min-w-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-2 pr-4 font-medium">Name</th>
                <th className="py-2 pr-4 font-medium">Version</th>
                <th className="py-2 pr-4 font-medium">Licence</th>
                <th className="py-2 font-medium">Scope</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((pkg) => (
                <tr key={`${pkg.name}@${pkg.version}`} className="border-t border-border">
                  <td className="py-2 pr-4 font-mono">{pkg.name}</td>
                  <td className="py-2 pr-4 font-mono">{pkg.version}</td>
                  <td className="py-2 pr-4">{pkg.license}</td>
                  <td className="py-2 text-muted-foreground">{pkg.scope}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {shown.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {data.npm.length === 0 ? "No npm packages found." : "No packages match the search."}
          </p>
        )}
      </div>

      <div className="min-w-0 space-y-3">
        <h3 className="text-sm font-semibold">Go modules</h3>
        {data.go.length === 0 ? (
          <p className="text-sm text-muted-foreground">No Go modules found.</p>
        ) : (
          <div className="min-w-0 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-2 pr-4 font-medium">Module</th>
                  <th className="py-2 pr-4 font-medium">Version</th>
                  <th className="py-2 font-medium">Kind</th>
                </tr>
              </thead>
              <tbody>
                {data.go.map((mod) => (
                  <tr key={`${mod.name}@${mod.version}`} className="border-t border-border">
                    <td className="py-2 pr-4 font-mono">{mod.name}</td>
                    <td className="py-2 pr-4 font-mono">{mod.version}</td>
                    <td className="py-2 text-muted-foreground">{mod.indirect ? "indirect" : "direct"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

// Third-party packages: the copyright line of LICENSE, the licence chips, and a collapsed list of the packages.
export function ThirdPartySection() {
  const licenses = useLoad(getLicenses, "licenses");
  const [open, setOpen] = useState(false);
  const data = licenses.data;

  return (
    <section aria-labelledby="third-party" className="min-w-0">
      <h2 id="third-party" className="mb-3 text-base font-semibold">
        Third-party packages
      </h2>
      <Card>
        <CardContent className="min-w-0 space-y-6 p-6">
          {licenses.loading && <p className="text-muted-foreground">Loading the packages…</p>}
          {licenses.error !== null && (
            <p role="alert" className="text-destructive">
              Could not load the packages: {licenses.error}
            </p>
          )}

          {data !== undefined && (
            <>
              {data.copyright !== null && <p className="text-sm">{data.copyright}</p>}
              <Summary data={data} />

              <div className="space-y-6">
                <Button variant="outline" size="sm" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
                  {open ? "Hide packages" : `Show all ${data.npm.length} packages`}
                </Button>
                {open && <PackageTables data={data} />}
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
