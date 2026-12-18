import { defineConfig } from "vitest/config";

// Integration tests: they talk to a running local stack, so the plain `pnpm test` run skips them.
export default defineConfig({
  test: {
    include: ["apps/**/*.int.test.ts"],
    exclude: ["**/node_modules/**"],
    testTimeout: 30_000,
  },
});
