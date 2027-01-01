import { describe, expect, it } from "vitest";
import { rulesFromForm, rulesProblem, type Rules } from "./rules";

const good: Rules = {
  weights: { class_12: 40, entrance: 60 }, entrance_out_of: 800, tie_breaks: ["class_12", "older"],
  conversions: [{ from: "st", to: "sc" }, { from: "women", to: "same" }],
};
const bad = (o: Record<string, unknown>) => rulesProblem({ ...good, ...o });

describe("rulesProblem answers the codes of app.merit_rules_problem, in its order", () => {
  it("passes good rules", () => {
    expect(rulesProblem(good)).toBeNull();
    expect(rulesProblem({ weights: { class_10: 100 }, tie_breaks: [], conversions: [] })).toBeNull();
  });

  it.each([
    ["bad_shape", null], ["bad_shape", []], ["bad_shape", { ...good, extra: 1 }], ["bad_shape", { weights: { class_10: 100 }, tie_breaks: [] }],
    ["bad_shape", { ...good, weights: [] }], ["bad_shape", { ...good, tie_breaks: {} }],
  ])("%s", (code, p) => expect(rulesProblem(p)).toBe(code));

  it("weights", () => {
    for (const weights of [{ interview: 100 }, { class_10: 0, class_12: 100 }, { class_10: 101 }, { class_10: 50.5, class_12: 49.5 }, { class_10: "100" }])
      expect(bad({ weights })).toBe("bad_weight");
    for (const weights of [{}, { class_10: 99 }, { class_10: 60, class_12: 60 }]) expect(bad({ weights })).toBe("weights_sum");
  });

  it("tie-breaks", () => {
    for (const tie_breaks of [["name"], [1], ["older", "older"]]) expect(bad({ tie_breaks })).toBe("tie_breaks");
  });

  it("the highest entrance score is there exactly when entrance is used", () => {
    expect(bad({ entrance_out_of: undefined })).toBe("entrance_out_of");
    for (const v of [null, 0, -1, 100001, "800"]) expect(bad({ entrance_out_of: v })).toBe("entrance_out_of");
    expect(rulesProblem({ weights: { class_10: 100 }, tie_breaks: [], conversions: [], entrance_out_of: 800 })).toBe("entrance_out_of");
    expect(rulesProblem({ weights: { class_10: 100 }, tie_breaks: ["entrance"], conversions: [] })).toBe("entrance_out_of");
    expect(rulesProblem({ weights: { class_10: 100 }, tie_breaks: ["entrance"], entrance_out_of: 100000, conversions: [] })).toBeNull();
  });

  it("conversions", () => {
    const pairs = [
      [{ from: "gen", to: "sc" }], [{ from: "sc", to: "sc" }], [{ from: "women", to: "gen" }], [{ from: "sc", to: "same" }], [{ from: "sc" }],
      [{ from: "sc", to: "st", extra: 1 }], ["sc"], [{ from: "sc", to: "st" }, { to: "st", from: "sc" }],
      Array.from({ length: 13 }, () => ({ from: "sc", to: "st" })),
    ];
    for (const conversions of pairs) expect(bad({ conversions })).toBe("conversions");
  });

  it("gives a category one row only, and takes a chain through a second category", () => {
    // A second row for the same category could never move anything.
    expect(bad({ conversions: [{ from: "st", to: "sc" }, { from: "st", to: "gen" }] })).toBe("conversions");
    expect(bad({ conversions: [{ from: "st", to: "sc" }, { from: "sc", to: "gen" }] })).toBeNull();
  });
});

describe("rulesFromForm", () => {
  const form = (o: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(o)) f.set(k, v);
    return f;
  };

  it("reads the weights, the highest score, the tie-breaks in order and the rows of conversions", () => {
    const f = form({
      weight_class_10: "", weight_class_12: " 40 ", weight_entrance: "60", entrance_out_of: "800",
      tie_1: "class_12", tie_2: "", tie_3: "older", from_1: "st", to_1: "sc", from_2: "", to_2: "", from_3: "women", to_3: "same",
    });
    expect(rulesFromForm(f)).toEqual({ rules: good });
  });

  it("takes a highest score with 8 decimals", () => {
    expect(rulesFromForm(form({ weight_entrance: "100", entrance_out_of: "99.12345678" }))).toMatchObject({ rules: { entrance_out_of: 99.12345678 } });
  });

  it("says the problem for what was typed wrong", () => {
    expect(rulesFromForm(form({ weight_class_12: "4o" }))).toEqual({ problem: "bad_weight" });
    expect(rulesFromForm(form({ weight_class_12: "1e2" }))).toEqual({ problem: "bad_weight" });
    expect(rulesFromForm(form({ weight_class_12: "60" }))).toEqual({ problem: "weights_sum" });
    expect(rulesFromForm(form({ weight_entrance: "100", entrance_out_of: "eight hundred" }))).toEqual({ problem: "entrance_out_of" });
    expect(rulesFromForm(form({ weight_class_12: "100", from_1: "st" }))).toEqual({ problem: "conversions" });
  });
});
