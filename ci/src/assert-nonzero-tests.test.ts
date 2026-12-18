import { describe, expect, it } from "vitest";
import { checkTap, checkVitestJson } from "./assert-nonzero-tests";

const vitest = (o: Record<string, number>) => JSON.stringify(o);

describe("checkVitestJson", () => {
  it("passes when tests ran and passed", () => {
    expect(checkVitestJson(vitest({ numTotalTests: 6, numPassedTests: 6 })).ok).toBe(true);
  });
  it("fails when no tests exist", () => {
    expect(checkVitestJson(vitest({ numTotalTests: 0, numPassedTests: 0 })).ok).toBe(false);
  });
  it("fails when every test was skipped", () => {
    const v = checkVitestJson(vitest({ numTotalTests: 6, numPassedTests: 0, numPendingTests: 6 }));
    expect(v.ok).toBe(false);
    expect(v.message).toMatch(/zero tests passed/i);
  });
  it("fails on a report it cannot read", () => {
    expect(checkVitestJson("not json").ok).toBe(false);
    expect(checkVitestJson("{}").ok).toBe(false);
  });
});

describe("checkTap (pg_prove summary)", () => {
  it("passes on a summary with tests", () => {
    const out = "guards.test.sql .. ok\nAll tests successful.\nFiles=1, Tests=3,  0 wallclock secs\nResult: PASS\n";
    expect(checkTap(out).ok).toBe(true);
  });
  it("fails when pg_prove found no tests", () => {
    const out = "Files=0, Tests=0,  0 wallclock secs\nResult: NOTESTS\n";
    const v = checkTap(out);
    expect(v.ok).toBe(false);
    expect(v.message).toMatch(/zero tests/i);
  });
  it("fails when there is no summary at all", () => {
    expect(checkTap("").ok).toBe(false);
    expect(checkTap("some unrelated output").ok).toBe(false);
  });
});
