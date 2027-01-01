import { defineConfig } from "vitest/config";

// The tests that write leads, which the PostgREST probe would see in its lists, so they run on their own, after `pnpm test:int` has
// finished (the postgrest-probe job runs the two one after the other): the assignment job under load (a thousand leads), the
// import that must write exactly ten (R1-M9), and the three privacy tests (R1-M12), which write enquiries and run the purge on them, and the breach test (R1-M13), which writes an enquiry and a breach, and the score import (R2-M8), which sends an application and publishes a form on a fixture programme.
export default defineConfig({
  test: {
    include: ["apps/worker/test/assignment.int.test.ts", "apps/worker/test/import-dob.int.test.ts", "apps/worker/test/purge.int.test.ts", "apps/worker/test/privacy-identify.int.test.ts", "apps/worker/test/access-export.int.test.ts", "apps/worker/test/breach-clocks.int.test.ts", "apps/worker/test/score-import.int.test.ts"],
    exclude: ["**/node_modules/**"],
    testTimeout: 180_000,
  },
});
