import { staffClaimMessage } from "@newage/core/auth";

// Every sentence a sign-in page can show, in the page language (English and Hindi). The address carries a short
// code and a language, never text, so a crafted link cannot put its own words on our page.
export type Lang = "en" | "hi";
export const parseLang = (v: string | null | undefined): Lang => (v === "hi" ? "hi" : "en");

type Pair = readonly [en: string, hi: string];
const say = (lang: Lang, p: Pair): string => p[lang === "hi" ? 1 : 0];

const SIGN_IN: Record<string, Pair> = {
  invalid_identifier_phone: ["Enter a 10 digit Indian mobile number.", "10 अंकों का भारतीय मोबाइल नंबर लिखें।"],
  invalid_identifier_email: ["Enter a valid email address.", "सही ईमेल पता लिखें।"],
  captcha_required: ["Complete the check below, then try again.", "नीचे दी गई जाँच पूरी करें, फिर दोबारा कोशिश करें।"],
  captcha_failed: ["The check did not pass. Try again.", "जाँच पूरी नहीं हुई। दोबारा कोशिश करें।"],
  rate_limited: ["Too many codes were asked for.", "बहुत ज़्यादा कोड माँगे गए हैं।"],
  locked: ["Too many wrong codes.", "बहुत ज़्यादा गलत कोड डाले गए।"],
  invalid: ["That code is not right. Check it and try again.", "यह कोड सही नहीं है। जाँचकर दोबारा लिखें।"],
  unavailable: ["Sign-in is not working right now. Try again in a few minutes.", "अभी साइन इन नहीं हो पा रहा। कुछ मिनट बाद दोबारा कोशिश करें।"],
};

const NOTICES: Record<string, Pair> = {
  signed_out: ["You are logged out on this device.", "आप इस डिवाइस पर लॉग आउट हो गए हैं।"],
  idle: ["You were signed out after a while with no activity.", "कुछ देर कोई गतिविधि न होने पर आपको साइन आउट कर दिया गया।"],
  absolute: ["Your sign-in time is over. Sign in again.", "आपके साइन इन का समय पूरा हो गया। दोबारा साइन इन करें।"],
  refresh: ["Your sign-in could not be renewed. Sign in again.", "आपका साइन इन नवीनीकृत नहीं हो सका। दोबारा साइन इन करें।"],
};

// "Try again in 3 minutes", from a number of seconds that came from our own redirect.
export function waitText(raw: string | undefined, lang: Lang = "en"): string {
  const s = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(s) || s <= 0) return "";
  const n = s < 90 ? s : Math.ceil(s / 60);
  return lang === "hi" ? ` ${n} ${s < 90 ? "सेकंड" : "मिनट"} बाद दोबारा कोशिश करें।` : ` Try again in ${n} ${s < 90 ? "seconds" : "minutes"}.`;
}

// What the sign-in form shows under the field for a code in the address, or null for a code we do not know.
export function signInError(code: string | undefined, by: "phone" | "email", wait: string | undefined, lang: Lang): string | null {
  if (!code) return null;
  const key = code === "invalid_identifier" ? `invalid_identifier_${by}` : code;
  const p = SIGN_IN[key];
  if (!p) return null;
  return say(lang, p) + (code === "rate_limited" || code === "locked" ? waitText(wait, lang) : "");
}

// A line above the form: signed out, or why the session ended. Codes from the address or from the guard.
export const signInNotice = (code: string | undefined, lang: Lang): string | null => (code && NOTICES[code] ? say(lang, NOTICES[code]) : null);

export const verifyError = (code: string | undefined, wait: string | undefined, lang: Lang): string | null => (code === "invalid" || code === "locked" || code === "unavailable" ? signInError(code, "phone", wait, lang) : null);

// Staff screens are in English.
const STAFF_SIGN_IN: Record<string, string> = { sso_failed: "Sign-in did not complete. Try again, or ask your administrator." };
export const staffSignInMessage = (code: string | undefined): string | null => (code ? (STAFF_SIGN_IN[code] ?? staffClaimMessage(code)) : null);

export const MFA_MESSAGES: Record<string, string> = {
  invalid: "That code is not right. Check the app and try again.",
  unavailable: "The authenticator check is not working right now. Try again in a few minutes.",
};

export const USER_DONE_MESSAGES: Record<string, string> = {
  invite: "Invitation recorded.",
  grant: "Request recorded.",
  approve: "Request approved.",
  reject: "Request rejected.",
  revoke: "Role ended.",
  offboard: "Access closed.",
};
