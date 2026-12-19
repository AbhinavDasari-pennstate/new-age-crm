import { describe, expect, it } from "vitest";
import { parseMyEnquiry } from "./my-enquiry";

const good = {
  lead_id: "l1", enquiry_ref: "NA-27-000123", first_name: "Asha", contact_masked: "98xxxxxx10",
  programmes: [{ slug: "bsc-physics", name: { en: "BSc Physics", hi: "बीएससी भौतिकी" } }],
  consents: [{ purpose: "counselling_contact", state: "given", since: "2026-12-19T10:00:00Z", notice_version: 1, label: { en: "Contact me", hi: "मुझसे संपर्क करें" } }],
};

describe("parseMyEnquiry", () => {
  it("reads what the database returns", () => {
    expect(parseMyEnquiry(good)).toEqual({
      leadId: "l1", enquiryRef: "NA-27-000123", firstName: "Asha", contactMasked: "98xxxxxx10",
      programmes: [{ slug: "bsc-physics", name: { en: "BSc Physics", hi: "बीएससी भौतिकी" } }],
      consents: [{ purpose: "counselling_contact", state: "given", since: "2026-12-19T10:00:00Z", supersededAt: null, noticeVersion: 1, label: { en: "Contact me", hi: "मुझसे संपर्क करें" } }],
      frozen: null,
      parentLinked: false,
    });
  });
  it("is null for no enquiry or a shape it does not know", () => {
    for (const bad of [null, undefined, {}, [], "x", { lead_id: 1, enquiry_ref: "x" }]) expect(parseMyEnquiry(bad)).toBeNull();
  });
  it("leaves out a consent or programme that does not make sense instead of showing a hole", () => {
    const r = parseMyEnquiry({ ...good, consents: [good.consents[0], { purpose: "x", state: "maybe", since: "s" }, null], programmes: [{ name: {} }] });
    expect(r?.consents).toHaveLength(1);
    expect(r?.programmes).toEqual([]);
  });
  it("reads a consent the handover replaced, and a profile held for want of a parent", () => {
    const r = parseMyEnquiry({ ...good, consents: [{ ...good.consents[0], state: "superseded" }], frozen: { erase_on: "2027-01-03" } });
    expect(r?.consents[0]?.state).toBe("superseded");
    expect(r?.frozen).toEqual({ eraseOn: "2027-01-03" });
    expect(parseMyEnquiry({ ...good, frozen: { nope: 1 } })?.frozen).toBeNull();
  });
  it("reads the day a consent ended and whether a parent is still linked", () => {
    const r = parseMyEnquiry({ ...good, parent_linked: true, consents: [{ ...good.consents[0], state: "superseded", superseded_at: "2026-12-20T09:00:00Z" }] });
    expect(r?.parentLinked).toBe(true);
    expect(r?.consents[0]?.supersededAt).toBe("2026-12-20T09:00:00Z");
    expect(parseMyEnquiry({ ...good, parent_linked: "yes" })?.parentLinked).toBe(false);
  });
  it("falls back to the purpose name when a label is missing", () => {
    expect(parseMyEnquiry({ ...good, consents: [{ ...good.consents[0], label: null }] })?.consents[0]?.label).toEqual({ en: "counselling_contact", hi: "counselling_contact" });
  });
});
