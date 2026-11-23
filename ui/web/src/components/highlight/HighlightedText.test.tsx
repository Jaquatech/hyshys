import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { HIGHLIGHT_COLORS, HIGHLIGHT_TEXT } from "@/lib/highlight-colors";
import type { TestMatch } from "@/lib/types";
import { HighlightedText } from "./HighlightedText";

function match(overrides: Partial<TestMatch>): TestMatch {
  return {
    rule_name: "Email",
    label: "EMAIL",
    placeholder: "<EMAIL_1>",
    start: 0,
    end: 0,
    value: "",
    ...overrides,
  };
}

function marks(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll("mark"));
}

describe("HighlightedText", () => {
  it("wraps an ASCII match in a mark", () => {
    const text = "Mail jan@x.fi now";
    const { container } = render(
      <HighlightedText text={text} matches={[match({ start: 5, end: 13, value: "jan@x.fi" })]} />,
    );

    const found = marks(container);
    expect(found).toHaveLength(1);
    expect(found[0]).toHaveTextContent("jan@x.fi");
    expect(container.querySelector("pre")?.textContent).toBe(text);
  });

  it("uses UTF-8 byte offsets when multibyte text comes before the match", () => {
    // "Hei " is 4 bytes, "ä" is 2 bytes, the space is 1 byte: the email starts at byte 7.
    const text = "Hei ä jan@x.fi";
    const { container } = render(
      <HighlightedText text={text} matches={[match({ start: 7, end: 15, value: "jan@x.fi" })]} />,
    );

    expect(marks(container)[0]).toHaveTextContent(/^jan@x\.fi$/);
  });

  it("uses UTF-8 byte offsets when an emoji comes before the match", () => {
    // The emoji is 4 bytes, the space is 1 byte: the email starts at byte 5.
    const text = "😀 jan@x.fi";
    const { container } = render(
      <HighlightedText text={text} matches={[match({ start: 5, end: 13, value: "jan@x.fi" })]} />,
    );

    expect(marks(container)[0]).toHaveTextContent(/^jan@x\.fi$/);
  });

  it("gives two matches with the same label the same colour class", () => {
    const text = "a@x.fi b@x.fi 10.0.0.1";
    const { container } = render(
      <HighlightedText
        text={text}
        matches={[
          match({ start: 0, end: 6, value: "a@x.fi" }),
          match({ start: 7, end: 13, value: "b@x.fi" }),
          match({ rule_name: "IPv4", label: "IPV4", placeholder: "<IPV4_1>", start: 14, end: 22, value: "10.0.0.1" }),
        ]}
      />,
    );

    const [first, second, third] = marks(container);
    expect(first).toHaveStyle({ backgroundColor: HIGHLIGHT_COLORS[0].bg });
    expect(second).toHaveStyle({ backgroundColor: HIGHLIGHT_COLORS[0].bg });
    expect(third).toHaveStyle({ backgroundColor: HIGHLIGHT_COLORS[1].bg });
  });

  it("draws every mark with white text on its highlight class", () => {
    const text = "a@x.fi and 10.0.0.1";
    const { container } = render(
      <HighlightedText
        text={text}
        matches={[
          match({ start: 0, end: 6, value: "a@x.fi" }),
          match({ rule_name: "IPv4", label: "IPV4", placeholder: "<IPV4_1>", start: 11, end: 19, value: "10.0.0.1" }),
        ]}
      />,
    );

    const found = marks(container);
    expect(found).toHaveLength(2);
    for (const mark of found) {
      expect(mark).toHaveStyle({ color: HIGHLIGHT_TEXT });
      expect(mark.style.backgroundColor).not.toBe("");
    }
    // The text outside the marks keeps the normal text colour.
    expect(container.querySelector("pre")).toHaveClass("text-foreground");
  });

  it("skips overlapping and out-of-range matches without throwing", () => {
    const text = "abcdefgh";
    const { container } = render(
      <HighlightedText
        text={text}
        matches={[
          match({ start: 0, end: 5, value: "abcde" }),
          match({ start: 3, end: 8, value: "defgh" }),
          match({ start: 100, end: 200, value: "" }),
          match({ start: 5, end: 5, value: "" }),
          match({ start: -1, end: 2, value: "" }),
        ]}
      />,
    );

    const found = marks(container);
    expect(found).toHaveLength(1);
    expect(found[0]).toHaveTextContent("abcde");
    expect(container.querySelector("pre")?.textContent).toBe(text);
  });

  it("renders plain text when there are no matches", () => {
    const text = "nothing to see here";
    const { container } = render(<HighlightedText text={text} matches={[]} />);

    expect(marks(container)).toHaveLength(0);
    expect(container.querySelector("pre")?.textContent).toBe(text);
  });

  it("reports hover with the match index and null on leave", () => {
    const onHover = vi.fn();
    const { container } = render(
      <HighlightedText text="jan@x.fi" matches={[match({ start: 0, end: 8, value: "jan@x.fi" })]} onHover={onHover} />,
    );

    const mark = marks(container)[0];
    fireEvent.mouseEnter(mark);
    fireEvent.mouseLeave(mark);

    expect(onHover).toHaveBeenNthCalledWith(1, 0);
    expect(onHover).toHaveBeenNthCalledWith(2, null);
  });
});
