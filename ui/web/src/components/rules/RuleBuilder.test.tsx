import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RuleBuilder } from "./RuleBuilder";
import { stubApi, stubResizeObserver, type Call } from "./test-helpers";
import type { Rule, TestResponse } from "@/lib/types";

// The engine reports the draft's pattern back as clean unless the pattern contains "bad".
function engineAnswer(body: unknown): TestResponse {
  const req = body as { text: string; rules: { pattern: string }[] };
  const broken = req.rules.some((r) => r.pattern.includes("bad"));
  return {
    cleaned: req.text,
    matches: [],
    rules: [],
    errors: broken ? ["regex: missing closing ]"] : [],
    total_micros: 0,
  };
}

const saved = (body: unknown) => ({ status: 201, body: { id: 1, ...(body as object) } });

function renderBuilder(editing: Rule | null = null) {
  const onSaved = vi.fn();
  const onOpenChange = vi.fn();
  render(<RuleBuilder open editing={editing} onSaved={onSaved} onOpenChange={onOpenChange} />);
  return { onSaved, onOpenChange };
}

const choose = (title: RegExp) => fireEvent.click(screen.getByRole("button", { name: title }));
const next = () => fireEvent.click(screen.getByRole("button", { name: "Next" }));
const creates = (calls: Call[]) => calls.filter((c) => c.method === "POST" && c.path === "/api/rules");
const engineCalls = (calls: Call[]) => calls.filter((c) => c.method === "POST" && c.path === "/api/test");

beforeEach(() => {
  stubResizeObserver();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("RuleBuilder", () => {
  it("creates one keyword rule per word when two words are entered", async () => {
    const calls = stubApi({
      "POST /api/test": (body) => ({ status: 200, body: engineAnswer(body) }),
      "POST /api/rules": (body) => saved(body),
    });
    const { onSaved } = renderBuilder();

    choose(/Specific words or names/);
    fireEvent.change(screen.getByLabelText(/Words or names, one per line/), {
      target: { value: "Acme\nFalcon" },
    });
    next();

    const save = await screen.findByRole("button", { name: "Save rules" });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);

    await waitFor(() => expect(creates(calls)).toHaveLength(2));
    expect(creates(calls).map((c) => c.body)).toEqual([
      { name: "Acme", kind: "keyword", pattern: "Acme", label: "CUSTOM", enabled: true, stage: "pre" },
      { name: "Falcon", kind: "keyword", pattern: "Falcon", label: "CUSTOM", enabled: true, stage: "pre" },
    ]);
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it("retries after a partial failure without re-creating the words already saved", async () => {
    let createCalls = 0;
    const calls = stubApi({
      "POST /api/test": (body) => ({ status: 200, body: engineAnswer(body) }),
      "POST /api/rules": (body) => {
        createCalls++;
        if (createCalls === 2) return { status: 500, body: { error: "server busy" } };
        return saved(body);
      },
    });
    const { onSaved, onOpenChange } = renderBuilder();

    choose(/Specific words or names/);
    fireEvent.change(screen.getByLabelText(/Words or names, one per line/), {
      target: { value: "Acme\nFalcon\nHarbor" },
    });
    next();

    const save = await screen.findByRole("button", { name: "Save rules" });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);

    expect(await screen.findByRole("alert")).toHaveTextContent("Saved 1 of 3 rules. server busy");
    expect(onOpenChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Save rules" }));

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    const names = creates(calls).map((c) => (c.body as { name: string }).name);
    expect(names).toEqual(["Acme", "Falcon", "Falcon", "Harbor"]);
    expect(names.filter((n) => n === "Acme")).toHaveLength(1);
    expect(names.filter((n) => n === "Harbor")).toHaveLength(1);
    expect(onSaved).toHaveBeenCalled();
  });

  it("keeps Save disabled while the engine reports an error, and enables it after a clean result", async () => {
    stubApi({ "POST /api/test": (body) => ({ status: 200, body: engineAnswer(body) }) });
    renderBuilder();

    choose(/Advanced: write a regex/);
    fireEvent.change(screen.getByLabelText("Regular expression"), { target: { value: "bad[ab" } });
    next();

    expect(await screen.findByText("regex: missing closing ]")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save rule" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.change(screen.getByLabelText("Regular expression"), { target: { value: "ab+" } });
    next();

    await waitFor(() => expect(screen.getByRole("button", { name: "Save rule" })).toBeEnabled());
  });

  it("coerces the label to A-Z, 0-9 and _", () => {
    stubApi({});
    renderBuilder();

    choose(/Advanced: write a regex/);
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "my label!" } });

    expect(screen.getByLabelText("Label")).toHaveValue("MY_LABEL_");
  });

  it("rejects lookahead at once and does not call the engine", async () => {
    const calls = stubApi({ "POST /api/test": (body) => ({ status: 200, body: engineAnswer(body) }) });
    renderBuilder();

    choose(/Advanced: write a regex/);
    fireEvent.change(screen.getByLabelText("Regular expression"), { target: { value: "(?=x)" } });

    expect(await screen.findByRole("alert")).toHaveTextContent(/not supported/);
    next();
    expect(engineCalls(calls)).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Save rule" })).toBeNull();
  });

  it("shows a server error on save and keeps the user's input", async () => {
    stubApi({
      "POST /api/test": (body) => ({ status: 200, body: engineAnswer(body) }),
      "POST /api/rules": () => ({ status: 400, body: { error: "label must start with A-Z" } }),
    });
    renderBuilder();

    choose(/Advanced: write a regex/);
    fireEvent.change(screen.getByLabelText("Regular expression"), { target: { value: "ab+" } });
    next();

    const save = await screen.findByRole("button", { name: "Save rule" });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);

    expect(await screen.findByRole("alert")).toHaveTextContent("label must start with A-Z");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByLabelText("Regular expression")).toHaveValue("ab+");
  });

  it("builds the pattern for a fixed format from an example", async () => {
    stubApi({ "POST /api/test": (body) => ({ status: 200, body: engineAnswer(body) }) });
    renderBuilder();

    choose(/A code with a fixed format/);
    fireEvent.change(screen.getByLabelText("Example"), { target: { value: "PROJ-1234" } });

    expect(screen.getByText("\\b[A-Za-z]{4}-\\d{4}\\b")).toBeInTheDocument();
  });

  it("edits a custom keyword rule with its values filled in and saves it with updateRule", async () => {
    const calls = stubApi({
      "POST /api/test": (body) => ({ status: 200, body: engineAnswer(body) }),
      "PUT /api/rules/8": (body) => ({ status: 200, body }),
    });
    const existing: Rule = { id: 8, name: "Acme", kind: "keyword", pattern: "Acme", label: "CODENAME", enabled: true };
    renderBuilder(existing);

    expect(screen.getByText("Step 2 of 3: Details")).toBeInTheDocument();
    expect(screen.getByLabelText("Label")).toHaveValue("CODENAME");
    expect(screen.getByLabelText("Rule name")).toHaveValue("Acme");
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();

    next();
    const save = await screen.findByRole("button", { name: "Save rule" });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);

    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(calls).toContainEqual(
      expect.objectContaining({
        method: "PUT",
        path: "/api/rules/8",
        body: { name: "Acme", pattern: "Acme", label: "CODENAME", stage: "pre" },
      }),
    );
    expect(creates(calls)).toHaveLength(0);
  });
});
