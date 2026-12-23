import { defineConfig } from "vitest/config";
import ack from "./vitest.int-ack.config";
import flows from "./vitest.flows.config";
import load from "./vitest.int-load.config";
import messaging from "./vitest.int-messaging.config";
import pilot from "./vitest.int-pilot.config";

// Integration tests: they talk to a running local stack, so the plain `pnpm test` run skips them.
export default defineConfig({
  test: {
    include: ["apps/**/*.int.test.ts"],
    // These files run side by side on one database. A test that needs it to itself, because it changes what the PostgREST probe reads or
    // claims queued work for the whole database, is named in a config of its own (each says why) and so is left out here.
    exclude: ["**/node_modules/**", ...[flows, load, messaging, ack, pilot].flatMap((c) => c.test?.include ?? [])],
    testTimeout: 30_000,
  },
});
