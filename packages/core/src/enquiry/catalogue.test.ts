import { describe, expect, it } from "vitest";
import { feeLines, formatDate, formatDateShort, formatInr, parseFeeLines, parseIntakes, parseProgrammes, parseScholarshipLines, parseSubjectLines, scholarshipLines } from "./catalogue";

const programme = {
  id: "p1", slug: "bsc-computing", name: { en: "BSc Computing", hi: "बीएससी कंप्यूटिंग" }, level: "UG", duration_months: 36,
  summary: { en: "Three years", hi: "तीन वर्ष" },
  fees: [{ label: { en: "Tuition", hi: "ट्यूशन" }, amount_inr: 45000, per: "year" }],
  scholarships: [{ name: { en: "Merit", hi: "मेरिट" }, detail: { en: "90 percent", hi: "90 प्रतिशत" } }],
  documents: [{ type: "class_12", for: "all" }],
  eligibility: { qualification: { en: "Class 12", hi: "कक्षा 12" }, min_percent: 50, subjects: [{ name: { en: "Maths", hi: "गणित" }, min_percent: 55 }] },
  entrance_basis: null, prospectus_file: "bsc.pdf",
};

describe("parseProgrammes", () => {
  it("reads what the database returns", () => {
    const [p] = parseProgrammes([programme]);
    expect(p?.name.hi).toBe("बीएससी कंप्यूटिंग");
    expect(p?.fees[0]?.amount_inr).toBe(45000);
    expect(p?.eligibility?.subjects[0]?.min_percent).toBe(55);
    expect(p?.prospectus_file).toBe("bsc.pdf");
  });
  it("reads how admission is decided as a pair, and as nothing when either language is missing", () => {
    expect(parseProgrammes([{ ...programme, entrance_basis: "Class 12 marks", entrance_basis_hi: "कक्षा 12 के अंक" }])[0]?.entrance_basis).toEqual({ en: "Class 12 marks", hi: "कक्षा 12 के अंक" });
    expect(parseProgrammes([{ ...programme, entrance_basis: "Class 12 marks", entrance_basis_hi: null }])[0]?.entrance_basis).toBeNull();
    expect(parseProgrammes([programme])[0]?.entrance_basis).toBeNull();
  });
  // What api.public_programmes really answered, pasted from psql over the migrations (R2-M5: the list of Setup, Documents).
  it("reads the documents list the SQL function returns, and refuses a type or a group it does not know", () => {
    const answer = JSON.parse(
      '[{"id": "33333333-3333-4333-8333-000000000001", "fees": [{"per": "year", "label": {"en": "Tuition", "hi": "ट्यूशन"}, "amount_inr": 45000}], "name": {"en": "BSc Physics", "hi": "बीएससी भौतिकी"}, "slug": "bsc-physics", "level": "UG", "summary": {"en": "Three years", "hi": "तीन वर्ष"}, "documents": [{"for": "all", "type": "class_12"}, {"for": "if_applies", "type": "income_certificate"}, {"for": "nri_foreign", "type": "passport"}], "eligibility": {}, "scholarships": [], "entrance_basis": null, "duration_months": 36, "prospectus_file": null, "entrance_basis_hi": null}]',
    ) as unknown;
    expect(parseProgrammes(answer)[0]?.documents).toEqual([{ type: "class_12", for: "all" }, { type: "income_certificate", for: "if_applies" }, { type: "passport", for: "nri_foreign" }]);
    expect(() => parseProgrammes([{ ...programme, documents: [{ type: "aadhaar_card", for: "all" }] }])).toThrow(/documents\[0\]/);
    expect(() => parseProgrammes([{ ...programme, documents: [{ type: "photo", for: "someone" }] }])).toThrow(/documents\[0\]/);
  });
  it("treats an empty rule as no rule", () => {
    expect(parseProgrammes([{ ...programme, eligibility: {} }])[0]?.eligibility).toBeNull();
  });
  it.each([
    ["a name without Hindi", { ...programme, name: { en: "x" } }],
    ["a fee with a made-up period", { ...programme, fees: [{ ...programme.fees[0], per: "decade" }] }],
    ["a fee that is not a number", { ...programme, fees: [{ ...programme.fees[0], amount_inr: "lots" }] }],
    ["a missing slug", { ...programme, slug: null }],
  ])("refuses %s", (_what, bad) => {
    expect(() => parseProgrammes([bad])).toThrow(/catalogue/);
  });
  it("refuses something that is not a list", () => {
    expect(() => parseProgrammes({ nope: 1 })).toThrow(/list/);
  });
});

describe("parseIntakes", () => {
  it("reads dates and nulls", () => {
    expect(parseIntakes([{ academic_year: "2027-28", opens_on: "2027-01-10", closes_on: null }])).toEqual([{ academic_year: "2027-28", opens_on: "2027-01-10", closes_on: null }]);
  });
});

describe("formatting", () => {
  it("groups rupees the Indian way", () => {
    expect(formatInr(450000, "en")).toBe("\u20B94,50,000");
  });
  it("writes a date in either language", () => {
    expect(formatDate("2027-01-10", "en")).toBe("10 January 2027");
    expect(formatDate("2027-01-10", "hi")).toBe("10 जनवरी 2027");
    expect(formatDate("soon", "en")).toBe("soon");
  });
  it("writes a short date for the narrow margin on a phone", () => {
    expect(formatDateShort("2026-12-18", "en")).toBe("18 Dec");
    expect(formatDateShort("2027-09-03", "en")).toBe("3 Sep");
    expect(formatDateShort("2026-12-18", "hi")).toBe("18 दिस");
    expect(formatDateShort("soon", "en")).toBe("soon");
  });
});

describe("Setup lines", () => {
  it("parses fees and gives the same text back", () => {
    const r = parseFeeLines("Tuition | ट्यूशन | 45,000 | year\nHostel | छात्रावास | 60000 | once\n\n");
    expect(r).toEqual({ ok: true, value: [
      { label: { en: "Tuition", hi: "ट्यूशन" }, amount_inr: 45000, per: "year" },
      { label: { en: "Hostel", hi: "छात्रावास" }, amount_inr: 60000, per: "once" },
    ] });
    if (r.ok) expect(parseFeeLines(feeLines(r.value))).toEqual(r);
  });
  it.each(["Tuition | 45000 | year", "Tuition | ट्यूशन | many | year", "Tuition | ट्यूशन | 45000 | decade", "Tuition | | 45000 | year", "Tuition | ट्यूशन | -1 | year"])("refuses the fee line %j and names the line", (line) => {
    const r = parseFeeLines(`Good | ठीक | 1 | once\n${line}`);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("Fee line 2");
  });
  it("parses scholarships and subjects, and round-trips them", () => {
    const s = parseScholarshipLines("Merit | मेरिट | 90 percent | 90 प्रतिशत");
    const sub = parseSubjectLines("Maths | गणित | 55");
    expect(s.ok && sub.ok).toBe(true);
    if (s.ok) expect(parseScholarshipLines(scholarshipLines(s.value))).toEqual(s);
    expect(parseScholarshipLines("Merit | मेरिट").ok).toBe(false);
    expect(parseSubjectLines("Maths | गणित | 120").ok).toBe(false);
  });
  it("treats empty text as an empty list", () => {
    expect(parseFeeLines("  \n ")).toEqual({ ok: true, value: [] });
  });
});
