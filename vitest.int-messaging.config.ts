import { defineConfig } from "vitest/config";

// The messaging integration tests (R1-M10). They run on their own, one file at a time, after `pnpm test:int` and `pnpm test:int:load`:
// each one claims what is queued for the whole database (the inbound events, the sends), and the withdrawal test withdraws a consent of
// the probe's fixture, which the PostgREST probe would see. Same stack and variables as `pnpm test:int` (the postgrest-probe job).
export default defineConfig({
  test: {
    include: ["apps/worker/test/abandonment.int.test.ts", "apps/worker/test/webhook-idempotency.int.test.ts", "apps/worker/test/unknown-sender.int.test.ts", "apps/worker/test/withdrawal-stops.int.test.ts", "apps/worker/test/deficiency.int.test.ts"],
    exclude: ["**/node_modules/**"],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
