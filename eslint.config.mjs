import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig(
  globalIgnores([
    "**/node_modules/**",
    "**/.next/**",
    "**/dist/**",
    "**/.turbo/**",
    "reports/**",
    "infra/cdk.out/**",
    "**/playwright-report/**",
    "**/test-results/**",
    // Deliberately broken inputs for ci-selftest. Never linted as source.
    "ci/fixtures/**",
  ]),
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    // The staff service worker is plain JavaScript in the browser's worker scope.
    files: ["apps/web/public/staff-sw.js"],
    languageOptions: { sourceType: "script", globals: { self: "readonly", URL: "readonly" } },
  },
  {
    files: ["**/*.mjs"],
    languageOptions: { globals: { console: "readonly", process: "readonly" } },
  },
);
