import { defineConfig } from "vitest/config";

// The tests that write leads, which the PostgREST probe would see in its lists, so they run on their own, after `pnpm test:int` has
// finished (the postgrest-probe job runs the two one after the other): the assignment job under load (a thousand leads), and the
// import that must write exactly ten (R1-M9).
export default defineConfig({
  test: {
    include: ["apps/worker/test/assignment.int.test.ts", "apps/worker/test/import-dob.int.test.ts"],
    exclude: ["**/node_modules/**"],
    testTimeout: 180_000,
  },
});
