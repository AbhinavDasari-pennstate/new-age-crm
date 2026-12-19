import { ApiError } from "@newage/core/auth";
import { describe, expect, it } from "vitest";
import { parseSetupForm, setupErrorCode, type SetupAction } from "./setup-actions";

const form = (o: Record<string, string>): FormData => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const programme = { kind: "programme", name: "BSc Physics", name_hi: "बीएससी भौतिकी", slug: "bsc-physics", level: "UG", duration_months: "36", summary_en: "Three years.", summary_hi: "तीन साल।", listed: "on" };

describe("parseSetupForm: programmes", () => {
  it("builds the payload the database function takes, from one line per fee and per requirement", () => {
    const r = parseSetupForm(form({
      ...programme, fees: "Tuition | ट्यूशन | 45,000 | year\nExam | परीक्षा | 2000 | semester", scholarships: "Merit | मेरिट | Top ranks | शीर्ष रैंक", requirements: "Marksheet | अंकपत्र",
      qualification_en: "Class 12 science", qualification_hi: "कक्षा 12 विज्ञान", min_percent: "60", subjects: "Physics | भौतिकी | 55", entrance_basis: "Merit", entrance_basis_hi: "योग्यता", prospectus_file: "bsc-physics.pdf",
    })) as SetupAction;
    expect(r.fn).toBe("save_programme");
    expect(r.p).toMatchObject({
      name: "BSc Physics", level: "UG", duration_months: "36", slug: "bsc-physics", listed: true, summary: { en: "Three years.", hi: "तीन साल।" },
      fees: [{ label: { en: "Tuition", hi: "ट्यूशन" }, amount_inr: 45000, per: "year" }, { label: { en: "Exam", hi: "परीक्षा" }, amount_inr: 2000, per: "semester" }],
      requirements: [{ en: "Marksheet", hi: "अंकपत्र" }],
      eligibility_rule: { qualification: { en: "Class 12 science", hi: "कक्षा 12 विज्ञान" }, min_percent: 60, subjects: [{ name: { en: "Physics", hi: "भौतिकी" }, min_percent: 55 }] },
      entrance_basis: "Merit", entrance_basis_hi: "योग्यता", prospectus_file: "bsc-physics.pdf",
    });
    expect(r.p).not.toHaveProperty("id");
  });
  it("keeps an id for a change, and an unticked box means not listed", () => {
    const id = "33333333-3333-4333-8333-000000000001";
    const r = parseSetupForm(form({ ...programme, listed: "off", id })) as SetupAction;
    expect(r.p).toMatchObject({ id, listed: false, fees: [], eligibility_rule: {} });
  });
  it("names the field and the line that is wrong, never echoing the text", () => {
    expect(parseSetupForm(form({ ...programme, fees: "Tuition | 45000" }))).toEqual({ error: "fees", line: 1, edit: "new" });
    expect(parseSetupForm(form({ ...programme, fees: "A | अ | 1 | year\nB | ब | x | year" }))).toMatchObject({ error: "fees", line: 2 });
    expect(parseSetupForm(form({ ...programme, requirements: "only english" }))).toMatchObject({ error: "requirements", line: 1 });
    expect(parseSetupForm(form({ ...programme, scholarships: "a | b" }))).toMatchObject({ error: "scholarships", line: 1 });
    expect(parseSetupForm(form({ ...programme, subjects: "Physics | भौतिकी | 200" }))).toMatchObject({ error: "subjects", line: 1 });
  });
  it("asks for a whole eligibility rule or none", () => {
    expect(parseSetupForm(form({ ...programme, qualification_en: "Class 12" }))).toEqual({ error: "eligibility", edit: "new" });
    expect(parseSetupForm(form({ ...programme, qualification_en: "a", qualification_hi: "b", min_percent: "101" }))).toMatchObject({ error: "eligibility" });
  });
  it("asks for how admission is decided in both languages or in neither", () => {
    expect(parseSetupForm(form({ ...programme, entrance_basis: "Class 12 marks" }))).toEqual({ error: "entrance", edit: "new" });
    expect(parseSetupForm(form({ ...programme, entrance_basis_hi: "कक्षा 12 के अंक" }))).toEqual({ error: "entrance", edit: "new" });
    expect((parseSetupForm(form({ ...programme })) as SetupAction).p).toMatchObject({ entrance_basis: "", entrance_basis_hi: "" });
  });
  it("refuses a missing name, an unknown level, a bad length and a bad id", () => {
    expect(parseSetupForm(form({ ...programme, name: "" }))).toMatchObject({ error: "bad_input" });
    expect(parseSetupForm(form({ ...programme, level: "MBA" }))).toMatchObject({ error: "bad_input" });
    expect(parseSetupForm(form({ ...programme, duration_months: "three" }))).toMatchObject({ error: "bad_input" });
    expect(parseSetupForm(form({ ...programme, id: "not-a-uuid" }))).toMatchObject({ error: "bad_input" });
    expect(parseSetupForm(form({ kind: "drop_table" }))).toMatchObject({ error: "bad_input" });
  });
});

describe("parseSetupForm: intakes", () => {
  it("takes a year and two optional dates", () => {
    expect((parseSetupForm(form({ kind: "intake", academic_year: "2027-28", opens_on: "2027-01-01", closes_on: "2027-06-30" })) as SetupAction).p).toEqual({ academic_year: "2027-28", opens_on: "2027-01-01", closes_on: "2027-06-30" });
    expect((parseSetupForm(form({ kind: "intake", academic_year: "2027-28" })) as SetupAction).p).toEqual({ academic_year: "2027-28", opens_on: "", closes_on: "" });
  });
  it("refuses a close before the open, a bad date and a blank year", () => {
    expect(parseSetupForm(form({ kind: "intake", academic_year: "x", opens_on: "2027-06-30", closes_on: "2027-01-01" }))).toMatchObject({ error: "dates" });
    expect(parseSetupForm(form({ kind: "intake", academic_year: "x", opens_on: "30/06/2027" }))).toMatchObject({ error: "bad_input" });
    expect(parseSetupForm(form({ kind: "intake", academic_year: "" }))).toMatchObject({ error: "bad_input" });
  });
});

describe("setupErrorCode", () => {
  it("turns the database's answer into a short code", () => {
    expect(setupErrorCode(new ApiError("x", 403, "42501"))).toBe("forbidden");
    expect(setupErrorCode(new ApiError("x", 409, "23505"))).toBe("duplicate");
    expect(setupErrorCode(new ApiError("x", 400, "23514"))).toBe("check");
    expect(setupErrorCode(new ApiError("x", 400, "22P02"))).toBe("bad_input");
    expect(setupErrorCode(new ApiError("x", 500, "XX000"))).toBe("failed");
    expect(setupErrorCode(new Error("network"))).toBe("failed");
  });
});
