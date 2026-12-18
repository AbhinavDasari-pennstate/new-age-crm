import { describe, expect, it } from "vitest";
import config from "../../vitest.config";

// The CDK synth in infra/test runs inside beforeAll, and a hook has its own timeout (hookTimeout, 10 s
// by default) apart from the test timeout. A slow runner turned that into "Hook timed out in 10000ms"
// and failed the unit job. Both are set once, here, for every test file; no test file sets its own.
describe("vitest timeouts", () => {
  it("gives hooks as long as tests, so a slow CDK synth in beforeAll cannot time out at 10 s", () => {
    expect(config.test?.hookTimeout).toBeGreaterThanOrEqual(60_000);
    expect(config.test?.testTimeout).toBeGreaterThanOrEqual(60_000);
  });
});
