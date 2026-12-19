import { describe, expect, it } from "vitest";
import { errorNotice, fill, text } from "./leads-copy";

// R1 gate: a person who took back "Contact me about my enquiry" is not called. The database refuses with contact_withdrawn; the page says it in
// plain words, and puts the date in a line where the Call and Reveal buttons were.
describe("the words for a person who withdrew the counselling contact", () => {
  it("the database's refusal has a sentence of its own, in both languages, and is not shown as a plain failure", () => {
    expect(errorNotice("contact_withdrawn", "en")).toBe("They withdrew 'Contact me about my enquiry'. Calls are off.");
    expect(errorNotice("contact_withdrawn", "en")).not.toBe(errorNotice("no_such_code", "en"));
    expect(errorNotice("contact_withdrawn", "hi")).toContain("कॉल बंद हैं");
    expect(errorNotice("contact_withdrawn", "hi")).not.toBe(errorNotice("no_such_code", "hi"));
  });

  it("the line carries the date of the withdrawal, and nothing is left unfilled", () => {
    expect(fill(text("en", "callsOff"), { date: "18 Dec 2026" })).toBe("They withdrew 'Contact me about my enquiry' on 18 Dec 2026. Calls are off.");
    expect(fill(text("hi", "callsOff"), { date: "18 दिस॰ 2026" })).toContain("18 दिस॰ 2026");
    expect(fill(text("hi", "callsOff"), { date: "x" })).not.toMatch(/[{}]/);
  });
});
