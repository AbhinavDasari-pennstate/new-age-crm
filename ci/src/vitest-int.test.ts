import { readdirSync } from "node:fs";
import { expect, it } from "vitest";
import int from "../../vitest.int.config";

// `pnpm test:int` runs its files side by side on one database. A test with a config of its own needs the database to itself: when the
// two document tests of R2-M4 also ran here, one's scan judged the other's virus file, and the job failed one time in four.
it("a test with a config of its own does not run in pnpm test:int too", async () => {
  const root = new URL("../../", import.meta.url);
  const others = readdirSync(root).filter((f) => /^vitest\..+\.config\.ts$/.test(f) && f !== "vitest.int.config.ts");
  expect(others).toContain("vitest.flows.config.ts");
  for (const name of others) {
    const config = (await import(new URL(name, root).href)) as { default: typeof int };
    expect(int.test?.exclude, name).toEqual(expect.arrayContaining(config.default.test?.include ?? []));
  }
});
