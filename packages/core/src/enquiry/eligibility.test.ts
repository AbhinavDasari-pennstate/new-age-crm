import { describe, expect, it } from "vitest";
import type { EligibilityRule } from "./catalogue";
import { evaluateEligibility } from "./eligibility";

const rule: EligibilityRule = { qualification: { en: "Class 12", hi: "कक्षा 12" }, min_percent: 50, subjects: [{ name: { en: "Maths", hi: "गणित" }, min_percent: 55 }] };

describe("evaluateEligibility", () => {
  it("has nothing to say when the college published no rule", () => {
    expect(evaluateEligibility(null, { overall: "90", subjects: [] })).toEqual({ status: "no_rule" });
  });
  it("is incomplete until every mark is a percentage", () => {
    expect(evaluateEligibility(rule, { overall: "", subjects: ["60"] }).status).toBe("incomplete");
    expect(evaluateEligibility(rule, { overall: "60", subjects: [""] }).status).toBe("incomplete");
    expect(evaluateEligibility(rule, { overall: "160", subjects: ["60"] }).status).toBe("incomplete");
    expect(evaluateEligibility(rule, { overall: "6x", subjects: ["60"] }).status).toBe("incomplete");
  });
  it("meets the rule exactly at the minimum", () => {
    expect(evaluateEligibility(rule, { overall: "50", subjects: ["55"] })).toEqual({ status: "meets" });
  });
  it("names each shortfall", () => {
    const r = evaluateEligibility(rule, { overall: "49.5", subjects: ["54"] });
    expect(r).toEqual({ status: "below", shortfalls: [
      { kind: "overall", need: 50, have: 49.5 },
      { kind: "subject", name: { en: "Maths", hi: "गणित" }, need: 55, have: 54 },
    ] });
  });
  it("needs only the overall mark for a rule with no subjects", () => {
    expect(evaluateEligibility({ ...rule, subjects: [] }, { overall: "75", subjects: [] })).toEqual({ status: "meets" });
  });
});
