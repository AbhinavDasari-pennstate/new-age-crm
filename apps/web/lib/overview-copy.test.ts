import { describe, expect, it } from "vitest";
import { listTitle, ofill, OVERVIEW_PAIRS, overviewDone, overviewError, otext } from "./overview-copy";

const placeholders = (s: string): string[] => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1] as string).sort();

describe("the Overview words", () => {
  it("every sentence is there in English and in Hindi, with the same blanks to fill", () => {
    for (const [key, [en, hi]] of Object.entries(OVERVIEW_PAIRS)) {
      expect(en.trim(), key).not.toBe("");
      expect(hi.trim(), key).not.toBe("");
      expect(placeholders(hi), key).toEqual(placeholders(en));
    }
  });
  it("uses no long dash anywhere: a sentence is not allowed one", () => {
    for (const [key, [en, hi]] of Object.entries(OVERVIEW_PAIRS)) expect(`${en}${hi}`, key).not.toMatch(/[\u2013\u2014]/);
  });
  it("never says what is not true of the screen: no demo or sample wording", () => {
    for (const [key, [en]] of Object.entries(OVERVIEW_PAIRS)) expect(en.toLowerCase(), key).not.toMatch(/\b(demo|synthetic|sample data|dummy)\b/);
  });
  it("fills the blanks and leaves none", () => {
    expect(ofill(otext("en", "stuckN"), { n: 3, t: 2 })).toBe("3 past the 2 day target");
    expect(ofill(otext("hi", "stuckN"), { n: 3, t: 2 })).not.toMatch(/[{}]/);
    expect(ofill(otext("en", "asOf"), { time: "6:30 pm" })).toBe("Figures as of 6:30 pm");
  });
  it("names a list by its figure, or by the stage it is about", () => {
    expect(listTitle("en", "stuck", "New")).toBe("Past the target in New");
    expect(listTitle("en", "waiting", "New")).toBe("Waiting in New");
    expect(listTitle("en", "qualified", "")).toBe("Qualified enquiries");
    expect(listTitle("hi", "stuck", "नई")).toContain("नई");
  });
  it("knows its codes, and reads an unknown error code as a plain failure, never as the code", () => {
    expect(overviewDone("baseline", "en")).toBe("Baseline recorded.");
    expect(overviewDone("zzz", "en")).toBeNull();
    expect(overviewError("short_window", "en")).toBe("The period must be at least two weeks.");
    expect(overviewError("<script>", "en")).toBe("That did not work. Nothing was changed.");
  });
});
