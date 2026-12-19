import { defineConfig } from "vitest/config";

// The load test of the assignment job, and the three privacy tests (R1-M12). The first writes a thousand leads and the others write
// enquiries and run the purge on them, which the PostgREST probe would see in its lists, so they run on their own, after
// `pnpm test:int` has finished (the postgrest-probe job runs the two one after the other).
export default defineConfig({
  test: {
    include: ["apps/worker/test/assignment.int.test.ts", "apps/worker/test/purge.int.test.ts", "apps/worker/test/privacy-identify.int.test.ts", "apps/worker/test/access-export.int.test.ts"],
    exclude: ["**/node_modules/**"],
    testTimeout: 180_000,
  },
});
