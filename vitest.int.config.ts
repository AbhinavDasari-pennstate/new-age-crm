import { defineConfig } from "vitest/config";

// Integration tests: they talk to a running local stack, so the plain `pnpm test` run skips them.
export default defineConfig({
  test: {
    include: ["apps/**/*.int.test.ts"],
    // These write enquiries the probe would see in its lists, and run afterwards on their own (vitest.int-load.config.ts).
    exclude: ["**/node_modules/**", "apps/worker/test/assignment.int.test.ts", "apps/worker/test/purge.int.test.ts", "apps/worker/test/privacy-identify.int.test.ts", "apps/worker/test/access-export.int.test.ts"],
    testTimeout: 30_000,
  },
});
