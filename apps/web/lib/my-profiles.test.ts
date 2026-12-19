import { describe, expect, it } from "vitest";
import { parseMyProfiles } from "./my-profiles";

const owner = {
  role: "owner", lead_id: "l1", enquiry_ref: "NA-27-000123", first_name: "Maya", last_name: "Rao", relation: "parent", can_pay: true, contact_masked: "98xxxxxx10", is_adult: false,
  programmes: [{ slug: "bsc-physics", name: { en: "BSc Physics", hi: "बीएससी भौतिकी" } }],
  consents: [{ purpose: "counselling_contact", state: "superseded", since: "2026-12-19T10:00:00Z", superseded_at: "2027-01-02T08:00:00Z", given_by: "parent", label: { en: "Contact me", hi: "मुझसे संपर्क करें" } }],
  turning18: { status: "open", window_ends_on: "2027-01-18", recovery_requested: false }, frozen: null,
};

describe("parseMyProfiles", () => {
  it("reads a child the parent owns, with the day a consent ended and who gave it", () => {
    const r = parseMyProfiles({ kind: "parent", verified: true, claim: null, profiles: [owner] });
    const p = r?.profiles[0];
    expect(p?.role).toBe("owner");
    if (p?.role !== "owner") return;
    expect(p.consents[0]).toMatchObject({ state: "superseded", supersededAt: "2027-01-02T08:00:00Z", givenBy: "parent" });
    expect(p.turning18).toEqual({ status: "open", windowEndsOn: "2027-01-18", recoveryRequested: false });
  });
  it("reads the day a profile was handed over for a parent who is now linked to an adult", () => {
    const r = parseMyProfiles({ kind: "parent", verified: true, claim: null, profiles: [{ role: "adult_linked", lead_id: "l1", enquiry_ref: "NA-27-000123", first_name: "Maya", last_name: "Rao", relation: "parent", can_pay: true, handed_over_at: "2027-01-02T08:00:00Z" }] });
    expect(r?.profiles[0]).toMatchObject({ role: "adult_linked", canPay: true, handedOverAt: "2027-01-02T08:00:00Z" });
    expect(parseMyProfiles({ kind: "parent", profiles: [{ role: "adult_linked", lead_id: "l1", enquiry_ref: "x" }] })?.profiles[0]).toMatchObject({ handedOverAt: null });
  });
  it("is null for a shape it does not know, and leaves out a profile that makes no sense", () => {
    for (const bad of [null, undefined, {}, [], "x", { kind: 1, profiles: [] }]) expect(parseMyProfiles(bad)).toBeNull();
    expect(parseMyProfiles({ kind: "parent", profiles: [{ role: "owner" }, null] })?.profiles).toEqual([]);
  });
});
