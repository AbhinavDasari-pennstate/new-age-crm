import { SAMPLE_FORM } from "@newage/core/forms-sample";
import { describe, expect, it } from "vitest";
import { fieldLine, formStatus, intakeOpen } from "./forms-builder";

describe("where a programme's form stands, in words", () => {
  const published = { version: 2, at: "2026-12-12T06:00:00Z" };
  it("says each of the four states", () => {
    expect(formStatus("en", false, null)).toBe("No form yet");
    expect(formStatus("en", true, null)).toBe("Draft, not published");
    expect(formStatus("en", false, published)).toBe("Version 2, published 12 Dec 2026");
    expect(formStatus("en", true, published)).toBe("Version 2 published, with changes not published yet");
    expect(formStatus("hi", false, published)).toContain("संस्करण 2");
  });
});

describe("the one line under a question", () => {
  const field = (key: string) => SAMPLE_FORM.sections.flatMap((s) => s.fields).find((f) => f.key === key)!;
  it("says the type, that it must be answered and when it shows", () => {
    expect(fieldLine("en", field("passport_no"), SAMPLE_FORM)).toBe("Text, must be answered, shown when Quota is NRI");
    expect(fieldLine("en", field("q_hostel01"), SAMPLE_FORM)).toBe("Choice");
    expect(fieldLine("hi", field("passport_no"), SAMPLE_FORM)).toBe("छोटा उत्तर, उत्तर ज़रूरी, तभी दिखता है जब कोटा का उत्तर एनआरआई हो");
  });
  it("puts a label that is a question in quotation marks, so the sentence reads", () => {
    expect(fieldLine("en", field("pwd_type"), SAMPLE_FORM)).toBe("Text, must be answered, shown when “Do you need accessibility support?” is Yes");
  });
});

describe("whether applications can be made today", () => {
  const intake = (opens_on: string | null, closes_on: string | null) => ({ opens_on, closes_on });
  it("counts an intake from its opening day to its closing day, and one with no opening date as closed", () => {
    expect(intakeOpen([], "2027-02-01")).toBe(false);
    expect(intakeOpen([intake(null, "2027-06-30")], "2027-02-01")).toBe(false);
    expect(intakeOpen([intake("2027-02-01", null)], "2027-02-01")).toBe(true);
    expect(intakeOpen([intake("2027-01-01", "2027-02-01")], "2027-02-01")).toBe(true);
    expect(intakeOpen([intake("2027-01-01", "2027-01-31")], "2027-02-01")).toBe(false);
    expect(intakeOpen([intake("2027-02-02", null)], "2027-02-01")).toBe(false);
  });
});
