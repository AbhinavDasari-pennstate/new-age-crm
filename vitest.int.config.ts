import { defineConfig } from "vitest/config";

// Integration tests: they talk to a running local stack, so the plain `pnpm test` run skips them.
export default defineConfig({
  test: {
    include: ["apps/**/*.int.test.ts"],
    // The flow tests change data, so they run on their own (vitest.flows.config.ts, the postgrest-flows CI job).
    // assignment.int.test.ts writes a thousand leads and import-dob.int.test.ts ten; both run afterwards on their own (vitest.int-load.config.ts).
    exclude: ["**/node_modules/**", "apps/worker/test/turning18.int.test.ts", "apps/worker/test/frozen_profile.int.test.ts", "apps/worker/test/assignment.int.test.ts", "apps/worker/test/import-dob.int.test.ts"],
    testTimeout: 30_000,
  },
});
