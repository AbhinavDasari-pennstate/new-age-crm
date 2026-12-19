import { defineConfig } from "vitest/config";

// The webhook acknowledgement under load (R1-M10): 50 deliveries a second for ten seconds through the real handler into the real database.
// It stores a few hundred raw events that the messaging job would pick up, so it runs last, after `pnpm test:int:messaging`.
export default defineConfig({
  test: {
    include: ["apps/worker/test/webhook-ack.load.ts"],
    exclude: ["**/node_modules/**"],
    testTimeout: 120_000,
    hookTimeout: 60_000,
  },
});
