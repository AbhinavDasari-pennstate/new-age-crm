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

describe("the parent section (R1-M7)", () => {
  const n = defaultNotices({ en: "Test College", hi: "टेस्ट कॉलेज" });
  const ok = n.en;
  it("is in both languages with the same purposes, and is valid", () => {
    expect(n.en.parent).toBeDefined();
    expect(n.hi.parent).toBeDefined();
    expect(n.hi.parent!.purposes.map((p) => p.purpose)).toEqual(n.en.parent!.purposes.map((p) => p.purpose));
    expect(n.hi.parent!.fields.map((f) => f.key)).toEqual(n.en.parent!.fields.map((f) => f.key));
    expect(noticeProblem(n.en)).toBeNull();
    expect(noticeProblem(n.hi)).toBeNull();
  });
  it("asks a parent for the counselling contact (required) and the child's own number (optional), never marketing", () => {
    expect(n.en.parent!.purposes.map((p) => [p.purpose, p.required])).toEqual([["counselling_contact", true], ["contact_child_directly", false]]);
    expect(n.en.parent!.purposes.some((p) => p.purpose.startsWith("marketing_") || p.purpose === "sharing_with_partner")).toBe(false);
  });
  it("keeps the Hindi parent wording in Devanagari and the adult section free of the child's number", () => {
    for (const p of n.hi.parent!.purposes) expect(p.label).toMatch(/[\u0900-\u097F]/);
    expect(n.en.purposes.map((p) => p.purpose)).not.toContain("contact_child_directly");
  });
  it.each([
    ["a section inside the parent section", { ...ok, parent: { ...ok.parent!, parent: ok.parent } }, /holds no section/],
    ["a parent section that is not an object", { ...ok, parent: "text" }, /holds no section/],
    ["marketing offered to a parent", { ...ok, parent: { ...ok.parent!, purposes: [...ok.parent!.purposes, { purpose: "marketing_email", label: "x", detail: "y", required: false }] } }, /no marketing/],
    ["sharing offered to a parent", { ...ok, parent: { ...ok.parent!, purposes: [...ok.parent!.purposes, { purpose: "sharing_with_partner", label: "x", detail: "y", required: false }] } }, /no marketing and no sharing/],
    ["a parent section without the required counselling contact", { ...ok, parent: { ...ok.parent!, purposes: [ok.parent!.purposes[1]] } }, /parent section: .*counselling/],
  ])("refuses %s", (_what, body, re) => {
    expect(noticeProblem(body)).toMatch(re);
  });
  it("is published with the notice, in the one SQL call", () => {
    const sql = publishNoticeSql({ en: "Test College", hi: "टेस्ट कॉलेज" });
    expect(sql).toContain("contact_child_directly");
    expect((sql.match(/::jsonb/g) ?? []).length).toBe(2);
  });
});

describe("the application sections (R2-M2)", () => {
  const n = defaultNotices({ en: "Test College", hi: "टेस्ट कॉलेज" });
  const ok = n.en;
  it("are in both languages with the same purposes and fields, and are valid", () => {
    for (const s of ["application", "application_parent"] as const) {
      expect(n.hi[s]!.purposes.map((p) => [p.purpose, p.required])).toEqual(n.en[s]!.purposes.map((p) => [p.purpose, p.required]));
      expect(n.hi[s]!.fields.map((f) => f.key)).toEqual(n.en[s]!.fields.map((f) => f.key));
      for (const p of n.hi[s]!.purposes) expect(p.label).toMatch(/[\u0900-\u097F]/);
    }
    expect(noticeProblem(n.en)).toBeNull();
    expect(noticeProblem(n.hi)).toBeNull();
  });
  it("ask for application processing alone, and say Aadhaar is never asked for", () => {
    for (const s of ["application", "application_parent"] as const) {
      expect(n.en[s]!.purposes.map((p) => [p.purpose, p.required])).toEqual([["application_processing", true]]);
      expect(JSON.stringify(n.en[s])).toContain("We never ask for your Aadhaar number.");
      expect(n.hi[s]!.fields.length).toBeGreaterThan(8);
      expect(n.en[s]!.fields.find((f) => f.key === "documents")?.label).toMatch(/marksheets, certificates, a passport/);
    }
  });
  const app = ok.application!;
  it.each([
    ["one of the two alone", { ...ok, application_parent: undefined }, /come together/],
    ["the other alone", { ...ok, application: undefined }, /come together/],
    ["processing not required", { ...ok, application: { ...app, purposes: app.purposes.map((p) => ({ ...p, required: false })) } }, /^application section: application processing/],
    ["marketing offered", { ...ok, application_parent: { ...app, purposes: [...app.purposes, { purpose: "marketing_email", label: "x", detail: "y", required: false }] } }, /no marketing and no sharing/],
    ["sharing offered", { ...ok, application: { ...app, purposes: [...app.purposes, { purpose: "sharing_with_partner", label: "x", detail: "y", required: false }] } }, /no marketing and no sharing/],
    ["a section inside one", { ...ok, application: { ...app, parent: app } }, /holds no section/],
    ["one inside the parent section", { ...ok, parent: { ...ok.parent!, application: app } }, /holds no section/],
    ["not an object", { ...ok, application: "text" }, /holds no section/],
  ])("refuses %s", (_what, body, re) => {
    expect(noticeProblem(JSON.parse(JSON.stringify(body)))).toMatch(re);
  });
});
