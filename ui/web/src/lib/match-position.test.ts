import { describe, expect, it } from "vitest";
import { positionOf } from "./match-position";

const base = { message: 0 as number | null, part: null as number | null, start: 5, end: 13 };

describe("positionOf", () => {
  const cases: [string, Parameters<typeof positionOf>[0], string][] = [
    ["user field", { ...base, message: -1, field: "user" }, "user field, bytes 5–13"],
    ["name", { ...base, message: 1, field: "name" }, "message 2 name, bytes 5–13"],
    ["tool_arguments call 0", { ...base, field: "tool_arguments", call: 0 }, "message 1 tool call 1 arguments, bytes 5–13"],
    ["tool_arguments call 2", { ...base, field: "tool_arguments", call: 2 }, "message 1 tool call 3 arguments, bytes 5–13"],
    ["function_arguments", { ...base, message: 2, field: "function_arguments" }, "message 3 function call arguments, bytes 5–13"],
    ["content string", { ...base, field: "content" }, "message 1, bytes 5–13"],
    ["content array part 1", { ...base, part: 1, field: "content" }, "message 1, part 2, bytes 5–13"],
    ["old row, no field", { ...base, message: 3 }, "message 4, bytes 5–13"],
    ["message -1 without field", { ...base, message: -1 }, "user field, bytes 5–13"],
  ];
  it.each(cases)("%s", (_name, m, expected) => {
    expect(positionOf(m)).toBe(expected);
  });
});
