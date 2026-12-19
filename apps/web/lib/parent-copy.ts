import type { Lang } from "./messages";

// The sentences of the parent-led start, the student's claim and the staff identity check, in both languages. An address
// carries a short code and a language, never text, so a crafted link cannot put its own words on our page.
type Pair = readonly [en: string, hi: string];
const say = (lang: Lang, p: Pair): string => p[lang === "hi" ? 1 : 0];
export const pick = say;

export const START_ERRORS: Record<string, Pair> = {
  invalid_identifier: ["Enter a 10 digit Indian mobile number or an email address.", "10 अंकों का भारतीय मोबाइल नंबर या ईमेल पता लिखें।"],
  captcha_required: ["Complete the check below, then try again.", "नीचे दी गई जाँच पूरी करें, फिर दोबारा कोशिश करें।"],
  captcha_failed: ["The check did not pass. Try again.", "जाँच पूरी नहीं हुई। दोबारा कोशिश करें।"],
  rate_limited: ["Too many codes were asked for.", "बहुत ज़्यादा कोड माँगे गए हैं।"],
  locked: ["Too many wrong codes.", "बहुत ज़्यादा गलत कोड डाले गए।"],
  invalid: ["That code is not right. Check it and try again.", "यह कोड सही नहीं है। जाँचकर दोबारा लिखें।"],
  taken: ["This number or address cannot be used here. Use a different one, or ask the admissions office.", "इस नंबर या पते का यहाँ उपयोग नहीं हो सकता। कोई दूसरा लें, या प्रवेश कार्यालय से पूछें।"],
  unavailable: ["This is not working right now. Try again in a few minutes.", "अभी यह काम नहीं कर रहा। कुछ मिनट बाद दोबारा कोशिश करें।"],
};

export const IDENTIFY_ERRORS: Record<string, Pair> = {
  invalid: ["Write your name, and your date of birth as day, month and the four digit year.", "अपना नाम लिखें, और जन्मतिथि दिन, महीना और चार अंकों के वर्ष में लिखें।"],
  declaration: ["Tick the box to say that these details are true.", "यह बताने के लिए बॉक्स पर टिक करें कि ये जानकारी सही है।"],
  not_adult: ["You need to be 18 or over to start this for your child.", "अपने बच्चे के लिए इसे शुरू करने के लिए आपकी उम्र 18 साल या ज़्यादा होनी चाहिए।"],
  declined: ["DigiLocker did not confirm your details. Try again, or ask the admissions office.", "DigiLocker ने आपकी जानकारी की पुष्टि नहीं की। दोबारा कोशिश करें, या प्रवेश कार्यालय से पूछें।"],
  unavailable: ["This is not working right now. Try again in a few minutes.", "अभी यह काम नहीं कर रहा। कुछ मिनट बाद दोबारा कोशिश करें।"],
  method_unavailable: ["This way of checking is not available. Ask the admissions office.", "जाँच का यह तरीका उपलब्ध नहीं है। प्रवेश कार्यालय से पूछें।"],
};

export const CONSENT_ERRORS: Record<string, Pair> = {
  counselling_required: ["Tick the first box, so that we can contact you about your child's enquiry. Without it we cannot answer.", "पहले बॉक्स पर टिक करें, ताकि हम आपके बच्चे की पूछताछ के बारे में आपसे संपर्क कर सकें। इसके बिना हम जवाब नहीं दे सकते।"],
  bad_purposes: ["Something in the form did not look right. Please fill it in again.", "फ़ॉर्म में कुछ ठीक नहीं लगा। कृपया उसे दोबारा भरें।"],
  bad_relation: ["Say whether you are the parent or the legal guardian.", "बताएँ कि आप माता-पिता हैं या कानूनी अभिभावक।"],
  notice_changed: ["The notice was updated while you were filling this in. Read it again and tick what you agree to.", "भरते समय सूचना बदल गई। उसे दोबारा पढ़ें और जिस पर आप सहमत हैं उस पर टिक करें।"],
  unavailable: ["This is not working right now. Try again in a few minutes.", "अभी यह काम नहीं कर रहा। कुछ मिनट बाद दोबारा कोशिश करें।"],
};

export const CHILD_ERRORS: Record<string, Pair> = {
  invalid_name: ["Write your child's first name and check the date of birth.", "अपने बच्चे का पहला नाम लिखें और जन्मतिथि जाँचें।"],
  invalid_state: ["Choose your state.", "अपना राज्य चुनें।"],
  bad_dob: ["Check the date. Write the day, the month and the four digit year, for example 14, 3, 2012.", "तारीख जाँचें। दिन, महीना और चार अंकों का वर्ष लिखें, जैसे 14, 3, 2012।"],
  child_is_adult: ["This form is for children under 18. Your child can make an enquiry for themselves.", "यह फ़ॉर्म 18 साल से कम उम्र के बच्चों के लिए है। आपका बच्चा अपनी पूछताछ खुद कर सकता है।"],
  child_phone: ["Write your child's 10 digit mobile number, or untick the box that lets us contact them directly.", "अपने बच्चे का 10 अंकों का मोबाइल नंबर लिखें, या सीधे संपर्क की अनुमति वाले बॉक्स से टिक हटाएँ।"],
  programme_unavailable: ["That programme is no longer open for enquiries. Choose another.", "यह कार्यक्रम अब पूछताछ के लिए खुला नहीं है। कोई दूसरा चुनें।"],
  too_many: ["You have added as many children as one account can hold. Ask the admissions office.", "एक खाते में जितने बच्चे जुड़ सकते हैं उतने आप जोड़ चुके हैं। प्रवेश कार्यालय से पूछें।"],
  already_added: ["That child was already added.", "इस बच्चे को पहले ही जोड़ा जा चुका है।"],
  unavailable: ["This is not working right now. Try again in a few minutes.", "अभी यह काम नहीं कर रहा। कुछ मिनट बाद दोबारा कोशिश करें।"],
};

export const CLAIM_ERRORS: Record<string, Pair> = {
  invalid: ["Check the reference number and write your date of birth as day, month and the four digit year.", "संदर्भ संख्या जाँचें और जन्मतिथि दिन, महीना और चार अंकों के वर्ष में लिखें।"],
  invalid_identifier: START_ERRORS.invalid_identifier!,
  captcha_required: START_ERRORS.captcha_required!,
  captcha_failed: START_ERRORS.captcha_failed!,
  rate_limited: START_ERRORS.rate_limited!,
  locked: START_ERRORS.locked!,
  not_adult: ["This is for people who are 18 or over. Your date of birth says you are not 18 yet.", "यह 18 साल या उससे ज़्यादा उम्र के लोगों के लिए है। आपकी जन्मतिथि के अनुसार आप अभी 18 के नहीं हुए हैं।"],
  nomatch: ["We could not match those details. Check the reference number and the date of birth, or ask the admissions office.", "हम इन जानकारियों का मिलान नहीं कर सके। संदर्भ संख्या और जन्मतिथि जाँचें, या प्रवेश कार्यालय से पूछें।"],
  declined: IDENTIFY_ERRORS.declined!,
  no_match: ["The details DigiLocker gave do not match this profile. Nothing was changed. You can ask a counsellor to check your identity instead.", "DigiLocker से मिली जानकारी इस प्रोफ़ाइल से मेल नहीं खाती। कुछ भी नहीं बदला। इसकी जगह आप काउंसलर से अपनी पहचान जँचवा सकते हैं।"],
  unavailable: IDENTIFY_ERRORS.unavailable!,
  method_unavailable: IDENTIFY_ERRORS.method_unavailable!,
};

/** The refusals whose words say to ask the admissions office: the page shows the office's phone and email beside them. */
const OFFICE_CODES = new Set(["taken", "declined", "method_unavailable", "too_many", "nomatch"]);
export const asksOffice = (code: string | undefined): boolean => !!code && OFFICE_CODES.has(code);

export const lookup = (table: Record<string, Pair>, code: string | undefined, lang: Lang, wait?: string): string | null => {
  const p = code ? table[code] : undefined;
  if (!p) return null;
  const n = Number.parseInt(wait ?? "", 10);
  if ((code === "rate_limited" || code === "locked") && Number.isFinite(n) && n > 0) {
    const s = n < 90 ? n : Math.ceil(n / 60);
    return say(lang, p) + (lang === "hi" ? ` ${s} ${n < 90 ? "सेकंड" : "मिनट"} बाद दोबारा कोशिश करें।` : ` Try again in ${s} ${n < 90 ? "seconds" : "minutes"}.`);
  }
  return say(lang, p);
};
