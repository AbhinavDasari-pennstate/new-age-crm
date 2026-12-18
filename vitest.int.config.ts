import { defineConfig } from "vitest/config";

// Integration tests: they talk to a running local stack, so the plain `pnpm test` run skips them.
export default defineConfig({
  test: {
    include: ["apps/**/*.int.test.ts"],
    // assignment.int.test.ts writes a thousand leads and runs afterwards on its own (vitest.int-load.config.ts).
    exclude: ["**/node_modules/**", "apps/worker/test/assignment.int.test.ts"],
    testTimeout: 30_000,
  },
});
