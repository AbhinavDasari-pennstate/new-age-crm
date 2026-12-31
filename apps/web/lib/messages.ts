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
  signed_out: ["You are signed out on this device.", "आप इस डिवाइस पर साइन आउट हो गए हैं।"],
  idle: ["You were signed out after a while with no activity.", "कुछ देर कोई गतिविधि न होने पर आपको साइन आउट कर दिया गया।"],
  absolute: ["Your sign-in time is over. Sign in again.", "आपके साइन इन का समय पूरा हो गया। दोबारा साइन इन करें।"],
  refresh: ["Your sign-in could not be renewed. Sign in again.", "आपका साइन इन नवीनीकृत नहीं हो सका। दोबारा साइन इन करें।"],
  unsaved: ["You were signed out, so the page you just filled in was not saved. Sign in and fill it in again.", "आप साइन आउट हो गए थे, इसलिए अभी भरा हुआ पेज सहेजा नहीं गया। साइन इन करके उसे दोबारा भरें।"],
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

// What the resend button on the code page reports: the new code is on its way, or the same limits as the first request.
export function resendNotice(code: string | undefined, wait: string | undefined, lang: Lang): { tone: "ok" | "warn"; text: string } | null {
  if (code === "sent") return { tone: "ok", text: say(lang, ["A new code is on its way.", "नया कोड भेजा जा रहा है।"]) };
  const text = code && ["rate_limited", "captcha_required", "captcha_failed", "unavailable"].includes(code) ? signInError(code, "phone", wait, lang) : null;
  return text ? { tone: "warn", text } : null;
}

// Staff screens, in the same two languages. Every text here is ours: a code in the address picks a sentence.
const STAFF_SIGN_IN: Record<string, Pair> = {
  sso_failed: ["Sign-in did not complete. Try again, or ask your administrator.", "साइन इन पूरा नहीं हुआ। दोबारा कोशिश करें, या अपने एडमिन से पूछें।"],
  sso_required: ["Sign in with your college Google or Microsoft account.", "अपने कॉलेज के Google या Microsoft खाते से साइन इन करें।"],
  email_not_verified: ["Your college account has not confirmed this email address.", "आपके कॉलेज खाते ने इस ईमेल पते की पुष्टि नहीं की है।"],
  domain_not_allowed: ["That email address is not one of your college's.", "यह ईमेल पता आपके कॉलेज का नहीं है।"],
  no_invitation: ["There is no invitation for this account. Ask your administrator.", "इस खाते के लिए कोई निमंत्रण नहीं है। अपने एडमिन से पूछें।"],
  access_closed: ["This account no longer has access. Ask your administrator.", "इस खाते की पहुँच बंद हो चुकी है। अपने एडमिन से पूछें।"],
  not_signed_in: ["Sign in first.", "पहले साइन इन करें।"],
};
export const staffSignInMessage = (code: string | undefined, lang: Lang): string | null => (code ? say(lang, STAFF_SIGN_IN[code] ?? STAFF_SIGN_IN.sso_failed!) : null);

const MFA: Record<string, Pair> = {
  invalid: ["That code is not right. Check the app and try again.", "यह कोड सही नहीं है। ऐप जाँचें और दोबारा कोशिश करें।"],
  unavailable: ["The authenticator check is not working right now. Try again in a few minutes.", "ऑथेंटिकेटर की जाँच अभी नहीं हो पा रही। कुछ मिनट बाद दोबारा कोशिश करें।"],
};
export const mfaError = (code: string | undefined, lang: Lang): string | null => (code && MFA[code] ? say(lang, MFA[code]) : null);

const USER_DONE: Record<string, Pair> = {
  invite: ["Invitation recorded.", "निमंत्रण दर्ज हो गया।"],
  grant: ["Request recorded.", "अनुरोध दर्ज हो गया।"],
  approve: ["Request approved.", "अनुरोध मंज़ूर हो गया।"],
  reject: ["Request rejected.", "अनुरोध अस्वीकार हो गया।"],
  revoke: ["Role ended.", "भूमिका समाप्त हो गई।"],
  offboard: ["Access closed.", "पहुँच बंद कर दी गई।"],
};
export const userDone = (code: string | undefined, lang: Lang): string | null => (code && USER_DONE[code] ? say(lang, USER_DONE[code]) : null);

// What went wrong on Users and Roles, from the short code user-actions.ts puts in the address.
const USER_ACTION: Record<string, Pair> = {
  bad_input: ["Check the details and try again.", "जानकारी जाँचें और दोबारा कोशिश करें।"],
  self: ["No one can change their own access.", "कोई भी अपनी पहुँच खुद नहीं बदल सकता।"],
  forbidden: ["You cannot do that. Set up your authenticator, or ask another administrator.", "आप यह नहीं कर सकते। अपना ऑथेंटिकेटर सेट करें, या किसी दूसरे एडमिन से कहें।"],
  domain: ["That email address is not one of your college's domains.", "यह ईमेल पता आपके कॉलेज के डोमेन में नहीं है।"],
  role: ["That role is not one a staff member can hold.", "यह भूमिका स्टाफ़ को नहीं दी जा सकती।"],
  staff: ["That person is not active staff.", "यह व्यक्ति सक्रिय स्टाफ़ नहीं है।"],
  programmes: ["Choose at least one programme for this role.", "इस भूमिका के लिए कम से कम एक कार्यक्रम चुनें।"],
  decided: ["That request was already decided.", "इस अनुरोध पर पहले ही फ़ैसला हो चुका है।"],
  expired: ["That request ran out of time. Ask for it again.", "इस अनुरोध का समय निकल गया। दोबारा अनुरोध करें।"],
  duplicate: ["That person already has an open invitation for this role.", "इस व्यक्ति के लिए इस भूमिका का निमंत्रण पहले से खुला है।"],
  check: ["Not allowed: you cannot approve your own request, or make a request for yourself.", "अनुमति नहीं: आप अपना अनुरोध खुद मंज़ूर नहीं कर सकते, और न अपने लिए अनुरोध कर सकते हैं।"],
  failed: ["Something went wrong. Try again.", "कुछ गड़बड़ हुई। दोबारा कोशिश करें।"],
};
export const userActionError = (code: string | undefined, lang: Lang): string | null => (code ? say(lang, USER_ACTION[code] ?? USER_ACTION.failed!) : null);
