import { describe, expect, it } from "vitest";
import { ENQUIRY_PURPOSES, defaultNotices, noticeProblem, publishNoticeSql } from "./notices";

describe("the default notice", () => {
  const n = defaultNotices({ en: "Test College", hi: "टेस्ट कॉलेज" });
  it("is valid in both languages", () => {
    expect(noticeProblem(n.en)).toBeNull();
    expect(noticeProblem(n.hi)).toBeNull();
  });
  it("lists the same purposes and fields in English and Hindi, so a version is never half translated", () => {
    expect(n.hi.purposes.map((p) => p.purpose)).toEqual(n.en.purposes.map((p) => p.purpose));
    expect(n.hi.fields.map((f) => f.key)).toEqual(n.en.fields.map((f) => f.key));
    expect(n.hi.purposes.map((p) => p.required)).toEqual(n.en.purposes.map((p) => p.required));
  });
  it("asks only for the enquiry purposes, and only the counselling contact is required", () => {
    expect(n.en.purposes.map((p) => p.purpose).sort()).toEqual([...ENQUIRY_PURPOSES].sort());
    expect(n.en.purposes.filter((p) => p.required).map((p) => p.purpose)).toEqual(["counselling_contact"]);
  });
  it("keeps the Hindi in Devanagari, not a copy of the English", () => {
    for (const p of n.hi.purposes) {
      expect(p.label).toMatch(/[\u0900-\u097F]/);
      expect(p.detail).not.toBe(n.en.purposes.find((e) => e.purpose === p.purpose)?.detail);
    }
  });
  it("names the college in each language's own script and nothing personal", () => {
    expect(n.en.title).toContain("Test College");
    expect(n.hi.title).toContain("टेस्ट कॉलेज");
    expect(n.hi.title + n.hi.intro).not.toContain("Test College");
    expect(JSON.stringify(n)).not.toMatch(/@|\+91|\d{10}/);
  });
});

describe("noticeProblem", () => {
  const ok = defaultNotices({ en: "C", hi: "सी" }).en;
  it.each([
    ["not an object", null, /object/],
    ["no title", { ...ok, title: "" }, /title/],
    ["no fields", { ...ok, fields: [] }, /fields/],
    ["an unknown purpose", { ...ok, purposes: [...ok.purposes, { purpose: "selling_data", label: "x", detail: "y", required: false }] }, /unknown purpose/],
    ["a repeated purpose", { ...ok, purposes: [...ok.purposes, ok.purposes[0]] }, /twice/],
    ["a purpose without detail", { ...ok, purposes: [{ ...ok.purposes[0], detail: "" }] }, /detail/],
    ["no required counselling purpose", { ...ok, purposes: ok.purposes.map((p) => ({ ...p, required: false })) }, /counselling/],
    ["counselling absent", { ...ok, purposes: ok.purposes.filter((p) => p.purpose !== "counselling_contact") }, /counselling/],
  ])("refuses %s", (_what, body, re) => {
    expect(noticeProblem(body)).toMatch(re);
  });
});

describe("publishNoticeSql", () => {
  it("makes one call with both languages and escapes a quote in the college name", () => {
    const sql = publishNoticeSql({ en: "St Mary's College", hi: "सेंट मैरी कॉलेज" });
    expect(sql.startsWith("select api.svc_publish_consent_notice(")).toBe(true);
    expect(sql).toContain("St Mary''s College");
    expect(sql).toContain("सेंट मैरी कॉलेज");
    expect((sql.match(/::jsonb/g) ?? []).length).toBe(2);
  });
});
