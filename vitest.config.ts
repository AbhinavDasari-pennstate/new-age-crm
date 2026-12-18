import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/**/*.test.ts", "apps/**/*.test.ts", "ci/**/*.test.ts", "infra/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/.next/**", "ci/fixtures/**", "apps/**/*.int.test.ts"],
    // The CDK synth in infra/test takes many seconds on a slow runner and runs in beforeAll, which has its own
    // timeout (hookTimeout). Both are set here, and pinned by ci/src/vitest-timeouts.test.ts.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
