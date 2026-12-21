import { test } from "node:test";
import assert from "node:assert/strict";
import { parseEnvFile } from "./envfile.js";

test("parseEnvFile keeps only HYSHYS_* keys, handles BOM, quotes, export and comments", () => {
  const input = [
    "\uFEFF# comment",
    "OPENAI_API_KEY=sk-should-be-ignored",
    "HYSHYS_MASTER_KEY='abc123'",
    'export HYSHYS_UPSTREAM = "http://127.0.0.1:11434"',
    "HYSHYS_EMPTY=",
    "HYSHYS_MASTER_KEY=override-val",
  ].join("\r\n");
  assert.deepEqual(parseEnvFile(input), {
    HYSHYS_MASTER_KEY: "override-val",
    HYSHYS_UPSTREAM: "http://127.0.0.1:11434",
    HYSHYS_EMPTY: "",
  });
});
