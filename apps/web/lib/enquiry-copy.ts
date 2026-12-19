import type { Lang } from "./messages";

// Every sentence on the enquiry pages, in both languages. A code in the address picks a sentence; the address never carries text.
type Pair = readonly [en: string, hi: string];
const say = (lang: Lang, p: Pair): string => p[lang === "hi" ? 1 : 0];

const ERRORS: Record<string, Pair> = {
  invalid_name: ["Enter your first name.", "अपना पहला नाम लिखें।"],
  invalid_state: ["Choose your state.", "अपना राज्य चुनें।"],
  invalid_contact: ["Enter a 10 digit Indian mobile number or an email address.", "10 अंकों का भारतीय मोबाइल नंबर या ईमेल पता लिखें।"],
  invalid_identifier: ["Enter a 10 digit Indian mobile number or an email address.", "10 अंकों का भारतीय मोबाइल नंबर या ईमेल पता लिखें।"],
  not_adult: ["This form is for people who are 18 or over. A parent or guardian needs to start this for you.", "यह फ़ॉर्म 18 साल या उससे ज़्यादा उम्र के लोगों के लिए है। आपके माता-पिता या अभिभावक को यह शुरू करना होगा।"],
  counselling_required: ["Tick the first box, so that we can contact you about your enquiry. Without it we cannot answer.", "पहले बॉक्स पर टिक करें, ताकि हम आपकी पूछताछ के बारे में आपसे संपर्क कर सकें। इसके बिना हम जवाब नहीं दे सकते।"],
  bad_purposes: ["Something in the form did not look right. Please fill it in again.", "फ़ॉर्म में कुछ ठीक नहीं लगा। कृपया उसे दोबारा भरें।"],
  captcha_required: ["Complete the check below, then try again.", "नीचे दी गई जाँच पूरी करें, फिर दोबारा कोशिश करें।"],
  captcha_failed: ["The check did not pass. Try again.", "जाँच पूरी नहीं हुई। दोबारा कोशिश करें।"],
  rate_limited: ["Too many codes were asked for.", "बहुत ज़्यादा कोड माँगे गए हैं।"],
  locked: ["Too many wrong codes.", "बहुत ज़्यादा गलत कोड डाले गए।"],
  notice_changed: ["The notice was updated while you were filling this in. Read it again and tick what you agree to.", "भरते समय सूचना बदल गई। उसे दोबारा पढ़ें और जिस पर आप सहमत हैं उस पर टिक करें।"],
  programme: ["That programme is no longer open for enquiries. Choose another.", "यह कार्यक्रम अब पूछताछ के लिए खुला नहीं है। कोई दूसरा चुनें।"],
  unavailable: ["Enquiries are not working right now. Try again in a few minutes.", "अभी पूछताछ नहीं हो पा रही। कुछ मिनट बाद दोबारा कोशिश करें।"],
};

// The codes that are about one box of the form, so the page shows them under it.
export const ERROR_FIELD: Record<string, "first_name" | "state" | "identifier"> = { invalid_name: "first_name", invalid_state: "state", invalid_contact: "identifier", invalid_identifier: "identifier" };

export function enquiryError(code: string | undefined, wait: string | undefined, lang: Lang): string | null {
  const p = code ? ERRORS[code] : undefined;
  if (!p) return null;
  const n = Number.parseInt(wait ?? "", 10);
  const suffix = (code === "rate_limited" || code === "locked") && Number.isFinite(n) && n > 0 ? (lang === "hi" ? ` ${n < 90 ? `${n} सेकंड` : `${Math.ceil(n / 60)} मिनट`} बाद दोबारा कोशिश करें।` : ` Try again in ${n < 90 ? `${n} seconds` : `${Math.ceil(n / 60)} minutes`}.`) : "";
  return say(lang, p) + suffix;
}

export const VERIFY_ERRORS = ["invalid", "locked", "unavailable"] as const;
export function verifyError(code: string | undefined, wait: string | undefined, lang: Lang): string | null {
  if (code === "invalid") return say(lang, ["That code is not right. Check it and try again.", "यह कोड सही नहीं है। जाँचकर दोबारा लिखें।"]);
  return code === "locked" || code === "unavailable" ? enquiryError(code, wait, lang) : null;
}
