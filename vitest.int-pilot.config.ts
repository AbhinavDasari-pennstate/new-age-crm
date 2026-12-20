import { defineConfig } from "vitest/config";

// The pilot report's integration test (R1-M15). It writes six enquiries and the college's baseline and compares whole-college counts before and after, so it
// runs alone, one file at a time, after `pnpm test:int` and the load and messaging runs. Same stack and variables as `pnpm test:int` (the postgrest-probe job).
export default defineConfig({
  test: {
    include: ["apps/worker/test/pilot-metrics.int.test.ts"],
    exclude: ["**/node_modules/**"],
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 60_000,
  },
});
