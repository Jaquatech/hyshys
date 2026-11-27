import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MatchesTable } from "./matches-table";
import type { MatchView } from "./run-view";

const user: MatchView = {
  message: -1,
  rule_name: "email",
  label: "EMAIL",
  placeholder: "<EMAIL_1>",
  start: 2,
  end: 10,
  part: null,
  field: "user",
  value: "a@b.test",
};

describe("MatchesTable position", () => {
  it("shows a user field match in words, never as message 0", () => {
    render(<MatchesTable matches={[user]} />);
    expect(screen.getByText("user field, bytes 2–10")).toBeTruthy();
    expect(screen.queryByText(/message 0/)).toBeNull();
  });
});
