import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/**/*.test.ts", "apps/**/*.test.ts", "ci/**/*.test.ts", "infra/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/.next/**", "ci/fixtures/**"],
  },
});
