import { describe, expect, it, vi } from "vitest";
import { lintTemplate } from "../../ci/src/lint-infra";
import { fakeApp } from "./fixtures";

vi.setConfig({ testTimeout: 60_000 });

describe("the planned infrastructure passes the CI policy lint", () => {
  it("has no finding in any stack of the example plan", () => {
    const stacks = fakeApp().synth().stacks;
    expect(stacks.length).toBeGreaterThanOrEqual(4);
    for (const s of stacks) expect(lintTemplate(s.stackName, s.template), s.stackName).toEqual([]);
  });
});
