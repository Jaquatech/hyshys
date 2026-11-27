import type { DebugMatch } from "./payload";

// Where a match sits, in words: the field and message it was found in, then the UTF-8 byte range.
export function positionOf(m: Pick<DebugMatch, "message" | "part" | "start" | "end" | "field" | "call">): string {
  const n = (m.message ?? -1) + 1;
  let where: string;
  if (m.message === null && m.field !== "user") {
    // Old row without a message number: only the byte range, as before.
    return `bytes ${m.start}–${m.end}`;
  } else if (m.field === "user" || (m.message ?? 0) < 0) {
    where = "user field";
  } else if (m.field === "name") {
    where = `message ${n} name`;
  } else if (m.field === "tool_arguments") {
    where = `message ${n} tool call ${(m.call ?? 0) + 1} arguments`;
  } else if (m.field === "function_arguments") {
    where = `message ${n} function call arguments`;
  } else {
    where = `message ${n}`;
    if (m.part !== null && m.part !== undefined) where += `, part ${m.part + 1}`;
  }
  return `${where}, bytes ${m.start}–${m.end}`;
}
