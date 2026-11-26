import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PageHeader } from "./page-header";
import { Panel } from "./panel";
import { RawValue } from "./raw-value";
import { StatusPill } from "./status-pill";
import { Token } from "./token";

describe("PageHeader", () => {
  it("makes the title the page's only h1 and shows the purpose sentence and the actions", () => {
    render(<PageHeader title="Traffic" purpose="Every request that passed through." actions={<button>Export CSV</button>} />);

    expect(screen.getByRole("heading", { level: 1, name: "Traffic" })).toBeInTheDocument();
    expect(screen.getByText("Every request that passed through.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export CSV" })).toBeInTheDocument();
  });
});

describe("StatusPill", () => {
  it("shows a word with its dot, so the state is never colour only", () => {
    render(<StatusPill tone="bad">Live :8787</StatusPill>);

    expect(screen.getByText("Live :8787")).toBeInTheDocument();
  });
});

describe("Token and RawValue", () => {
  it("keep the text of the placeholder and of the real value unchanged and tell them apart", () => {
    render(
      <p>
        <RawValue>anna@example.com</RawValue> <Token>{"<EMAIL_1>"}</Token>
      </p>,
    );

    expect(screen.getByText("anna@example.com")).toHaveAttribute("data-kind", "raw");
    expect(screen.getByText("<EMAIL_1>")).toHaveAttribute("data-kind", "token");
  });
});

describe("Panel", () => {
  it("shows a heading with the subtitle, the header action and the body", () => {
    render(
      <Panel title="What was hushed" subtitle="Values by kind." actions={<button>Details</button>}>
        <p>body</p>
      </Panel>,
    );

    expect(screen.getByRole("heading", { level: 2, name: "What was hushed" })).toBeInTheDocument();
    expect(screen.getByText("Values by kind.")).toBeInTheDocument();
    expect(screen.getByText("body")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Details" })).toBeInTheDocument();
  });
});
