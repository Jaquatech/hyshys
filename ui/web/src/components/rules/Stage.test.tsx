import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RulesInbox } from "./RulesInbox";
import { stubApi, stubResizeObserver, type Call, type Reply } from "./test-helpers";
import type { Rule } from "@/lib/types";

const rules: Rule[] = [
  { id: 1, name: "Email", kind: "builtin", pattern: "email", label: "EMAIL", enabled: true, stage: "pre" },
  { id: 2, name: "secret_unknown", kind: "builtin", pattern: "secret_unknown", label: "SECRET", enabled: false, stage: "post" },
  { id: 9, name: "Project codes", kind: "regex", pattern: "PROJ-\\d{4}", label: "PROJECT", enabled: true, stage: "pre" },
  { id: 10, name: "Late codes", kind: "regex", pattern: "LATE-\\d{4}", label: "LATE", enabled: true, stage: "post" },
];

const BUILTINS = [
  { name: "email", label: "EMAIL", pattern: "[a-z]+@[a-z]+", validated: false },
  { name: "secret_unknown", label: "SECRET", pattern: "[A-Za-z0-9]{12,}", validated: false },
];

function routes(extra: Record<string, (body: unknown) => Reply> = {}): Record<string, (body: unknown) => Reply> {
  return {
    "GET /api/rules": () => ({ status: 200, body: rules }),
    "GET /api/rules/builtin": () => ({ status: 200, body: BUILTINS }),
    ...extra,
  };
}

function renderInbox(path = "/rules") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <RulesInbox />
    </MemoryRouter>,
  );
}

const putsOf = (calls: Call[]) => calls.filter((c) => c.method === "PUT");

beforeEach(() => {
  stubResizeObserver();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("rule stage in the Rules page", () => {
  it("shows a Post badge on post rules only, and the Post chip filters", async () => {
    stubApi(routes());
    renderInbox();
    const list = await screen.findByRole("listbox", { name: "Rule list" });
    const names = () => within(list).getAllByRole("option").map((o) => o.querySelector("p")?.textContent);

    await waitFor(() => expect(names()).toHaveLength(4));
    const options = within(list).getAllByRole("option");
    for (const o of options) {
      const count = ["Pre", "Post"].filter((t) => within(o).queryByText(t) !== null).length;
      expect(count).toBe(1);
    }
    const badged = options.filter((o) => within(o).queryByText("Post") !== null).map((o) => o.querySelector("p")?.textContent);
    expect(badged.sort()).toEqual(["Late codes", "secret_unknown"]);

    fireEvent.click(screen.getByRole("button", { name: "Post" }));
    expect(names().sort()).toEqual(["Late codes", "secret_unknown"]);
  });

  it("shows the stage of a built-in post rule as read-only text", async () => {
    stubApi(routes());
    renderInbox("/rules?rule=2");
    await screen.findByRole("heading", { level: 2, name: "secret_unknown" });
    expect(screen.getByText("Stage: Post (set by the detector)")).toBeInTheDocument();
    expect(screen.queryByLabelText("Stage")).not.toBeInTheDocument();
  });

  it("shows the Pre stage line on a pre built-in rule", async () => {
    stubApi(routes());
    renderInbox("/rules?rule=1");
    await screen.findByRole("heading", { level: 2, name: "Email" });
    expect(screen.getByText("Stage: Pre (set by the detector)")).toBeInTheDocument();
    expect(screen.queryByText("Stage: Post (set by the detector)")).not.toBeInTheDocument();
  });

  it("shows the saved stage of a custom rule with its help line and sends a change", async () => {
    const calls = stubApi(
      routes({ "PUT /api/rules/9": () => ({ status: 200, body: { ...rules[2], stage: "post" } }) }),
    );
    renderInbox("/rules?rule=9");
    await screen.findByRole("heading", { level: 2, name: "Project codes" });

    const select = screen.getByLabelText("Stage") as HTMLSelectElement;
    expect(select.value).toBe("pre");
    expect(
      screen.getByText("Post rules run after the pre rules and see what they found. Pre rules always win overlaps."),
    ).toBeInTheDocument();

    fireEvent.change(select, { target: { value: "post" } });
    fireEvent.click(within(screen.getByRole("region", { name: "Rule editor" })).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(putsOf(calls)).toHaveLength(1));
    expect(putsOf(calls)[0]?.body).toEqual({ stage: "post" });
  });

  it("brings a saved post stage back in the editor", async () => {
    stubApi(routes());
    renderInbox("/rules?rule=10");
    await screen.findByRole("heading", { level: 2, name: "Late codes" });
    expect((screen.getByLabelText("Stage") as HTMLSelectElement).value).toBe("post");
  });
});
