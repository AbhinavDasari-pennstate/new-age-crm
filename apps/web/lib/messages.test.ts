import { staffClaimCodes } from "@newage/core/auth";
import { describe, expect, it } from "vitest";
import { parseLang, signInError, signInNotice, staffSignInMessage, verifyError, waitText } from "./messages";

const refusals = ["invalid_identifier", "captcha_required", "captcha_failed", "rate_limited", "locked", "invalid", "unavailable"];

describe("messages", () => {
  it("has a sentence in both languages for every refusal the OTP service can give, on both forms", () => {
    for (const lang of ["en", "hi"] as const) {
      for (const by of ["phone", "email"] as const) for (const c of refusals) expect(signInError(c, by, "30", lang), `${c} ${by} ${lang}`).toMatch(/\S/);
      for (const c of ["signed_out", "idle", "absolute", "refresh"]) expect(signInNotice(c, lang), `${c} ${lang}`).toMatch(/\S/);
    }
    expect(signInError("invalid_identifier", "phone", undefined, "hi")).toBe("10 अंकों का भारतीय मोबाइल नंबर लिखें।");
    expect(signInError("invalid_identifier", "email", undefined, "en")).toBe("Enter a valid email address.");
  });
  it("shows no text for a code we do not know, however the address was written", () => {
    expect(signInError("<script>", "phone", undefined, "en")).toBeNull();
    expect(signInError(undefined, "phone", undefined, "en")).toBeNull();
    expect(signInNotice("<b>x</b>", "en")).toBeNull();
    expect(verifyError("captcha_required", undefined, "en")).toBeNull();
    expect(verifyError("locked", "1500", "en")).toBe("Too many wrong codes. Try again in 25 minutes.");
  });
  it("adds the wait to a limit and to nothing else", () => {
    expect(signInError("rate_limited", "phone", "45", "en")).toBe("Too many codes were asked for. Try again in 45 seconds.");
    expect(signInError("rate_limited", "phone", "45", "hi")).toBe("बहुत ज़्यादा कोड माँगे गए हैं। 45 सेकंड बाद दोबारा कोशिश करें।");
    expect(signInError("invalid", "phone", "45", "en")).not.toContain("45");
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
    expect(waitText("1800", "hi")).toBe(" 30 मिनट बाद दोबारा कोशिश करें।");
    for (const bad of [undefined, "", "abc", "-5", "0"]) expect(waitText(bad)).toBe("");
  });
  it("knows two languages and defaults to English", () => {
    expect(parseLang("hi")).toBe("hi");
    for (const v of ["en", "fr", "", null, undefined, "HI"]) expect(parseLang(v)).toBe("en");
  });
});
