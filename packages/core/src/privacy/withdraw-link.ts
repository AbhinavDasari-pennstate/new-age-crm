import { createHmac, timingSafeEqual } from "node:crypto";

// The one-tap withdrawal link that goes in the footer of every marketing message (blueprint 7.30, C-1). R1-M12 owns the page the link
// opens and this helper; the messaging milestone (R1-M10) calls withdrawLink() for each message it sends.
//
// The link names the person's enquiry reference and the purpose, and carries a signature, so a link cannot be made for someone
// else's reference by guessing. The signature has no expiry on purpose: a message may be read months after it was sent and the
// person must still be able to stop the next one. A link that is replayed only withdraws a marketing consent again, which changes
// nothing the second time. It cannot withdraw anything but marketing, and it reveals nothing about the profile.
//
// The key is derived from the server's session secret and a label, so the signature cannot be reused for any other signed value.

export const WITHDRAW_PURPOSES = ["marketing_whatsapp", "marketing_email", "marketing_sms"] as const;
export type WithdrawPurpose = (typeof WITHDRAW_PURPOSES)[number];

export const isWithdrawPurpose = (p: string): p is WithdrawPurpose => (WITHDRAW_PURPOSES as readonly string[]).includes(p);

const REF = /^NA-\d{2}-\d{6}$/;
export const isEnquiryRef = (s: string): boolean => REF.test(s);

const sign = (secret: string, ref: string, purpose: string): Buffer => {
  const key = createHmac("sha256", secret).update("withdraw-link-key").digest();
  return createHmac("sha256", key).update(`${ref}|${purpose}`).digest();
};

/** The signature for one reference and purpose, as the link carries it (base64url, 43 characters). */
export function withdrawToken(secret: string, enquiryRef: string, purpose: WithdrawPurpose): string {
  if (secret.length < 32) throw new Error("the secret for withdrawal links must be at least 32 characters");
  if (!isEnquiryRef(enquiryRef)) throw new Error("not an enquiry reference");
  return sign(secret, enquiryRef, purpose).toString("base64url");
}

/** True only for the signature withdrawToken gives for exactly this reference and purpose. Any other input is false, never an error. */
export function verifyWithdrawToken(secret: string, enquiryRef: string, purpose: string, token: string): boolean {
  if (secret.length < 32 || !isEnquiryRef(enquiryRef) || !isWithdrawPurpose(purpose) || !/^[A-Za-z0-9_-]{43}$/.test(token)) return false;
  const want = sign(secret, enquiryRef, purpose);
  const got = Buffer.from(token, "base64url");
  return got.length === want.length && timingSafeEqual(got, want);
}

/** The full link for a message footer. `lang` is the language the person reads the message in; English is the default and is not written. */
export function withdrawLink(o: { baseUrl: string; secret: string; enquiryRef: string; purpose: WithdrawPurpose; lang?: "en" | "hi" }): string {
  const u = new URL("/privacy/withdraw", o.baseUrl);
  u.searchParams.set("ref", o.enquiryRef);
  u.searchParams.set("purpose", o.purpose);
  if (o.lang === "hi") u.searchParams.set("lang", "hi");
  u.searchParams.set("t", withdrawToken(o.secret, o.enquiryRef, o.purpose));
  return u.toString();
}

/** Reads a link's address back into its parts, or null when it is not one of ours or the signature is wrong. */
export function parseWithdrawLink(secret: string, url: string | URL): { enquiryRef: string; purpose: WithdrawPurpose; lang: "en" | "hi" } | null {
  const u = typeof url === "string" ? new URL(url) : url;
  const ref = u.searchParams.get("ref") ?? "";
  const purpose = u.searchParams.get("purpose") ?? "";
  if (!verifyWithdrawToken(secret, ref, purpose, u.searchParams.get("t") ?? "") || !isWithdrawPurpose(purpose)) return null;
  return { enquiryRef: ref, purpose, lang: u.searchParams.get("lang") === "hi" ? "hi" : "en" };
}
