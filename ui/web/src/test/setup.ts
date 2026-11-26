import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterEach, vi } from "vitest";

// Slow CI machines: every findBy*/waitFor waits up to 5 s for its real condition, and a test may take 15 s.
// Tests that wait for something should not pass their own shorter timeout.
configure({ asyncUtilTimeout: 5000 });
vi.setConfig({ testTimeout: 15000 });

// Vitest runs without globals, so RTL does not clean up between tests on its own.
afterEach(() => {
  cleanup();
});
