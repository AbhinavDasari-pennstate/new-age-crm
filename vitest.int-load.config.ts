import { defineConfig } from "vitest/config";

// The load test of the assignment job. It writes a thousand leads, which the PostgREST probe would see in its lists, so it runs on
// its own, after `pnpm test:int` has finished (the postgrest-probe job runs the two one after the other).
export default defineConfig({
  test: {
    include: ["apps/worker/test/assignment.int.test.ts"],
    exclude: ["**/node_modules/**"],
    testTimeout: 180_000,
  },
});
