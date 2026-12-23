import { defineConfig } from "vitest/config";

// The flow tests CHANGE data: they make people, move ownership, freeze and erase profiles. They run one file at a time, in their
// own CI job on a fresh stack, never beside the PostgREST probe, which expects the fixture to stay as it was loaded.
export default defineConfig({
  test: {
    include: ["apps/worker/test/turning18.int.test.ts", "apps/worker/test/frozen_profile.int.test.ts", "apps/worker/test/form-schema.int.test.ts", "apps/worker/test/malware.int.test.ts", "apps/worker/test/signed-url.int.test.ts"],
    exclude: ["**/node_modules/**"],
    fileParallelism: false,
    testTimeout: 60_000,
  },
});
