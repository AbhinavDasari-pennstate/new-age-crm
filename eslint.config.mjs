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
    rules: {
      "no-restricted-imports": ["error", { patterns: [{ group: ["serwist", "serwist/*", "@serwist/*"], importNames: ["defaultCache"] }] }],
    },
  },
  {
    files: ["apps/web/public/staff-sw.js", "apps/web/public/sw.js"],
    languageOptions: { sourceType: "script", globals: { self: "readonly", URL: "readonly", importScripts: "readonly", caches: "readonly", indexedDB: "readonly", fetch: "readonly", Headers: "readonly" } },
  },
  {
    files: ["**/*.mjs"],
    languageOptions: { globals: { console: "readonly", process: "readonly" } },
  },
);
