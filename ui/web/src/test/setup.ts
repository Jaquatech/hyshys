import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// Vitest runs without globals, so RTL does not clean up between tests on its own.
afterEach(() => {
  cleanup();
});
