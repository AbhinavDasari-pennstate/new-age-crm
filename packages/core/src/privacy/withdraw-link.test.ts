import { describe, expect, it } from "vitest";
import { isWithdrawPurpose, parseWithdrawLink, verifyWithdrawToken, withdrawLink, withdrawToken } from "./withdraw-link";

// Derived at run time so no secret-looking literal sits in the repository.
const SECRET = "k".repeat(40) + String(1 + 1);
const OTHER = "j".repeat(40) + String(1 + 1);
const REF = "NA-27-000123";

describe("withdrawal link", () => {
  it("round trips: the link a message carries opens to the same reference and purpose", () => {
    const url = withdrawLink({ baseUrl: "https://college.example", secret: SECRET, enquiryRef: REF, purpose: "marketing_whatsapp" });
    expect(url.startsWith("https://college.example/privacy/withdraw?")).toBe(true);
    expect(parseWithdrawLink(SECRET, url)).toEqual({ enquiryRef: REF, purpose: "marketing_whatsapp", lang: "en" });
  });

  it("carries Hindi when asked and nothing for English", () => {
    expect(withdrawLink({ baseUrl: "https://c.example", secret: SECRET, enquiryRef: REF, purpose: "marketing_email", lang: "hi" })).toContain("lang=hi");
    expect(withdrawLink({ baseUrl: "https://c.example", secret: SECRET, enquiryRef: REF, purpose: "marketing_email", lang: "en" })).not.toContain("lang=");
    expect(parseWithdrawLink(SECRET, withdrawLink({ baseUrl: "https://c.example", secret: SECRET, enquiryRef: REF, purpose: "marketing_sms", lang: "hi" }))?.lang).toBe("hi");
  });

  it("a signature for one reference or one purpose is refused for another", () => {
    const t = withdrawToken(SECRET, REF, "marketing_whatsapp");
    expect(verifyWithdrawToken(SECRET, REF, "marketing_whatsapp", t)).toBe(true);
    expect(verifyWithdrawToken(SECRET, "NA-27-000124", "marketing_whatsapp", t)).toBe(false);
    expect(verifyWithdrawToken(SECRET, REF, "marketing_email", t)).toBe(false);
  });

  it("a signature made under another secret is refused", () => {
    expect(verifyWithdrawToken(SECRET, REF, "marketing_sms", withdrawToken(OTHER, REF, "marketing_sms"))).toBe(false);
  });

  it("refuses a token that is altered, short, long or empty, and never throws", () => {
    const t = withdrawToken(SECRET, REF, "marketing_whatsapp");
    const flipped = (t[0] === "A" ? "B" : "A") + t.slice(1);
    for (const bad of [flipped, t.slice(1), t + "A", "", "not a token"]) expect(verifyWithdrawToken(SECRET, REF, "marketing_whatsapp", bad)).toBe(false);
  });

  it("is only for marketing: the counselling contact and the application cannot be withdrawn by a link", () => {
    for (const p of ["counselling_contact", "application_processing", "scholarship_assessment", "sharing_with_partner", ""]) {
      expect(isWithdrawPurpose(p)).toBe(false);
      expect(verifyWithdrawToken(SECRET, REF, p, withdrawToken(SECRET, REF, "marketing_email"))).toBe(false);
    }
  });

  it("refuses a link that is not ours or that was edited", () => {
    const url = withdrawLink({ baseUrl: "https://c.example", secret: SECRET, enquiryRef: REF, purpose: "marketing_whatsapp" });
    expect(parseWithdrawLink(SECRET, url.replace("marketing_whatsapp", "marketing_email"))).toBeNull();
    expect(parseWithdrawLink(SECRET, "https://c.example/privacy/withdraw")).toBeNull();
    expect(parseWithdrawLink(OTHER, url)).toBeNull();
  });

  it("will not sign with a weak secret or for something that is not a reference", () => {
    expect(() => withdrawToken("short", REF, "marketing_sms")).toThrow();
    expect(() => withdrawToken(SECRET, "NA-27-12", "marketing_sms")).toThrow();
    expect(verifyWithdrawToken("short", REF, "marketing_sms", "A".repeat(43))).toBe(false);
  });

  it("the signature is a function of the reference and purpose only: it does not expire", () => {
    expect(withdrawToken(SECRET, REF, "marketing_sms")).toBe(withdrawToken(SECRET, REF, "marketing_sms"));
  });
});
