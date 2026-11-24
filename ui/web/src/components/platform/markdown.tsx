import type { ReactNode } from "react";
import type { Components } from "react-markdown";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Link } from "react-router-dom";
import "./markdown.css";

interface MarkdownProps {
  children: string;
  // Names of the docs the page can open (as in /api/docs). A relative link to one of them becomes an in-page
  // link to /docs/<name>; any other relative link is shown as plain text.
  docNames?: readonly string[];
  // Optional overrides for single elements (the version page marks its running release). They are merged over the
  // defaults below, so a page that passes none renders exactly as before.
  components?: Components;
}

// Relative links to a markdown file: ./docs/PERFORMANCE.md, PERFORMANCE.md, ../README.md, README.md.
// Group 1 is the file stem.
const DOC_LINK = /^(?:\.{1,2}\/)*(?:docs\/)?([^/#?]+)\.md(?:[#?].*)?$/i;
const EXTERNAL = /^https?:\/\//i;

// Where a link points: an external URL (new tab), a document inside the admin UI, or nothing (plain text).
export function linkTarget(href: string | undefined, docNames: readonly string[]): { kind: "external" | "doc" | "text"; to: string } {
  if (!href) return { kind: "text", to: "" };
  if (EXTERNAL.test(href)) return { kind: "external", to: href };
  // Scheme links (mailto:), protocol-relative, absolute paths and in-page anchors are not followed.
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("/") || href.startsWith("#")) return { kind: "text", to: "" };
  const match = DOC_LINK.exec(href);
  if (match) {
    const name = match[1].toLowerCase();
    if (docNames.includes(name)) return { kind: "doc", to: `/docs/${name}` };
  }
  return { kind: "text", to: "" };
}

// Renders markdown as React elements. No raw HTML (skipHtml), no images (their alt text is shown instead, so the
// page makes no requests of its own), external links open in a new tab, code and tables scroll inside their block.
export function Markdown({ children, docNames = [], components: overrides }: MarkdownProps) {
  const components: Components = {
    a: ({ href, children: label }) => {
      const target = linkTarget(href, docNames);
      if (target.kind === "external") {
        return (
          <a href={target.to} target="_blank" rel="noreferrer">
            {label}
          </a>
        );
      }
      if (target.kind === "doc") return <Link to={target.to}>{label}</Link>;
      return <span>{label}</span>;
    },
    img: ({ alt }) => <span className="text-muted-foreground">{alt ?? ""}</span>,
    pre: ({ children: block }: { children?: ReactNode }) => <pre className="md-pre">{block}</pre>,
    table: ({ children: rows }) => (
      <div className="md-table">
        <table>{rows}</table>
      </div>
    ),
    ...overrides,
  };

  return (
    <div className="md">
      <ReactMarkdown skipHtml remarkPlugins={[remarkGfm]} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  );
}
