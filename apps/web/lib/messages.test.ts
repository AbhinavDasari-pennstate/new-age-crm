import { describe, expect, it } from "vitest";
import { staffClaimCodes } from "@newage/core/auth";
import { EXPIRY_MESSAGES, SIGN_IN_MESSAGES, staffSignInMessage, waitText } from "./messages";

describe("messages", () => {
  it("has a sentence for every refusal the OTP service can give", () => {
    for (const c of ["invalid_identifier", "captcha_required", "captcha_failed", "rate_limited", "locked", "invalid", "unavailable"]) expect(SIGN_IN_MESSAGES[c], c).toBeTruthy();
    for (const c of ["idle", "absolute", "refresh"]) expect(EXPIRY_MESSAGES[c], c).toBeTruthy();
  });
  it("has a sentence for every staff claim code and for a failed SSO, and none for rubbish", () => {
    for (const c of [...staffClaimCodes, "sso_failed"]) expect(staffSignInMessage(c)).toMatch(/\w/);
    expect(staffSignInMessage(undefined)).toBeNull();
    expect(staffSignInMessage("<script>")).toBe("Sign-in did not complete. Try again, or ask your administrator.");
  });
  it("words a wait in seconds or minutes and ignores anything that is not a number", () => {
    expect(waitText("30")).toBe(" Try again in 30 seconds.");
    expect(waitText("1800")).toBe(" Try again in 30 minutes.");
    expect(waitText("91")).toBe(" Try again in 2 minutes.");
    for (const bad of [undefined, "", "abc", "-5", "0"]) expect(waitText(bad)).toBe("");
  });
});
