import { defineConfig } from "vitest/config";

// Integration tests: they talk to a running local stack, so the plain `pnpm test` run skips them.
export default defineConfig({
  test: {
    include: ["apps/**/*.int.test.ts"],
    // The flow tests change data, so they run on their own (vitest.flows.config.ts, the postgrest-flows CI job).
    // assignment.int.test.ts writes a thousand leads and import-dob.int.test.ts ten; both run afterwards on their own (vitest.int-load.config.ts),
    // with the three privacy tests (R1-M12), which write enquiries and run the purge on them.
    // The messaging tests (R1-M10, and the abandonment job of R2-M3) change what the PostgREST probe reads (new leads, a withdrawn consent) and claim queued work for the whole database, so they run
    // afterwards, one file at a time (vitest.int-messaging.config.ts).
    exclude: [
      "**/node_modules/**",
      "apps/worker/test/turning18.int.test.ts",
      "apps/worker/test/frozen_profile.int.test.ts",
      "apps/worker/test/form-schema.int.test.ts",
      "apps/worker/test/assignment.int.test.ts",
      "apps/worker/test/import-dob.int.test.ts",
      "apps/worker/test/purge.int.test.ts",
      "apps/worker/test/privacy-identify.int.test.ts",
      "apps/worker/test/access-export.int.test.ts",
      "apps/worker/test/breach-clocks.int.test.ts",
      "apps/worker/test/abandonment.int.test.ts",
      "apps/worker/test/webhook-idempotency.int.test.ts",
      "apps/worker/test/unknown-sender.int.test.ts",
      "apps/worker/test/withdrawal-stops.int.test.ts",
      "apps/worker/test/pilot-metrics.int.test.ts",
    ],
    testTimeout: 30_000,
  },
});
