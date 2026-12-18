import { describe, expect, it } from "vitest";
import { nextStaffStep, staffClaimMessage } from "./staff-flow";

describe("nextStaffStep", () => {
  it("is done at aal2", () => expect(nextStaffStep({ aal: "aal2", factors: [] })).toEqual({ step: "done" }));
  it("asks for the authenticator code when one is enrolled and verified", () => {
    expect(nextStaffStep({ aal: "aal1", factors: [{ id: "f1", type: "totp", status: "verified" }] })).toEqual({ step: "mfa_challenge", factorId: "f1" });
  });
  it("asks to enrol when there is no verified TOTP factor: none, unfinished, or another type", () => {
    expect(nextStaffStep({ aal: "aal1", factors: [] })).toEqual({ step: "mfa_enrol" });
    expect(nextStaffStep({ aal: "aal1", factors: [{ id: "f1", type: "totp", status: "unverified" }] })).toEqual({ step: "mfa_enrol" });
    expect(nextStaffStep({ aal: "aal1", factors: [{ id: "f2", type: "phone", status: "verified" }] })).toEqual({ step: "mfa_enrol" });
  });
  it("treats a missing level as aal1", () => expect(nextStaffStep({ aal: undefined, factors: [] })).toEqual({ step: "mfa_enrol" }));
});

describe("staffClaimMessage", () => {
  it("has a plain sentence for each refusal the database gives", () => {
    for (const code of ["sso_required", "email_not_verified", "domain_not_allowed", "no_invitation", "access_closed", "not_signed_in"]) {
      expect(staffClaimMessage(code), code).not.toMatch(/_/);
    }
  });
  it("says nothing specific for an unknown code", () => expect(staffClaimMessage("surprise")).toBe("Sign-in did not complete. Try again, or ask your administrator."));
});
