import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { Markdown, linkTarget } from "./markdown";

function renderMarkdown(source: string, docNames: string[] = []) {
  return render(
    <MemoryRouter>
      <Markdown docNames={docNames}>{source}</Markdown>
    </MemoryRouter>,
  );
}

describe("Markdown", () => {
  it("renders a GFM table as a table", () => {
    renderMarkdown("| Name | Value |\n| --- | --- |\n| a | 1 |\n");

    const table = screen.getByRole("table");
    expect(table.closest(".md-table")).not.toBeNull();
    expect(screen.getByRole("columnheader", { name: "Name" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "1" })).toBeInTheDocument();
  });

  it("does not render raw HTML, such as a script tag", () => {
    const { container } = renderMarkdown("Before.\n\n<script>window.hacked = true</script>\n\n<b>bold</b>\n\nAfter.");

    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("b")).toBeNull();
    expect(screen.getByText("After.")).toBeInTheDocument();
  });

  it("opens external links in a new tab without a referrer", () => {
    renderMarkdown("[Project](https://example.com/hyshys)");

    const link = screen.getByRole("link", { name: "Project" });
    expect(link).toHaveAttribute("href", "https://example.com/hyshys");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noreferrer");
  });

  it("maps a relative link to a known document onto the docs page", () => {
    renderMarkdown("See [Performance](./docs/PERFORMANCE.md).", ["readme", "performance"]);

    expect(screen.getByRole("link", { name: "Performance" })).toHaveAttribute("href", "/docs/performance");
  });

  it("shows other relative links as plain text", () => {
    renderMarkdown("See [the schema](../db/schema.sql) and [the brief](docs/PHASE1_BRIEF.md).", ["readme"]);

    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("the schema")).toBeInTheDocument();
    expect(screen.getByText("the brief")).toBeInTheDocument();
  });

  it("puts code blocks in a block that scrolls on its own", () => {
    const { container } = renderMarkdown("```\nconst a = 1\n```");

    const pre = container.querySelector("pre");
    expect(pre).toHaveClass("md-pre");
    expect(pre?.textContent).toContain("const a = 1");
  });
});

describe("linkTarget", () => {
  it.each([
    ["https://example.com", "external"],
    ["PERFORMANCE.md", "doc"],
    ["../README.md#intro", "doc"],
    ["#section", "text"],
    ["/docs/readme", "text"],
    ["mailto:someone@example.com", "text"],
    ["//example.com/x", "text"],
    [undefined, "text"],
  ])("classifies %s as %s", (href, kind) => {
    expect(linkTarget(href, ["readme", "performance"]).kind).toBe(kind);
  });
});
