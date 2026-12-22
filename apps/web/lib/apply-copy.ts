import type { FieldType } from "@newage/core/forms";
import type { Lang } from "./messages";

// Every word of the applicant's application pages, English and Hindi side by side. The database's codes become sentences
// here; an address only ever carries a code.

type Pair = readonly [string, string];

const T = {
  // The same pages serve an applicant and the parent of a child, so only the account page's heading says whose it is.
  application: ["Application", "आवेदन"],
  yourApplication: ["Your application", "आपका आवेदन"],
  childApplication: ["Your child's application", "आपके बच्चे का आवेदन"],
  notStarted: ["You have not started this application yet.", "आपने यह आवेदन अभी शुरू नहीं किया है।"],
  start: ["Start the application", "आवेदन शुरू करें"],
  notOpen: ["Applications are not open now. Ask the admissions office when they open.", "अभी आवेदन नहीं लिए जा रहे हैं। प्रवेश कार्यालय से पूछें कि कब खुलेंगे।"],
  resume: ["Continue the application", "आवेदन जारी रखें"],
  sentAs: ["Application number", "आवेदन संख्या"],
  sentOn: ["Sent on {date}", "{date} को भेजा गया"],
  read: ["Read the application", "आवेदन पढ़ें"],
  unavailable: ["That did not work. Try again in a few minutes.", "यह नहीं हो सका। कुछ मिनट बाद दोबारा कोशिश करें।"],
  applyTitle: ["Apply for admission", "प्रवेश के लिए आवेदन करें"],
  applyFor: ["Apply for {name}", "{name} के लिए आवेदन करें"],
  choicesTitle: ["Programme choices", "पाठ्यक्रम के विकल्प"],
  first: ["First choice", "पहला विकल्प"],
  second: ["Second choice (you can leave this empty)", "दूसरा विकल्प (खाली छोड़ सकते हैं)"],
  third: ["Third choice (you can leave this empty)", "तीसरा विकल्प (खाली छोड़ सकते हैं)"],
  choose: ["Choose", "चुनें"],
  intake: ["Year of admission", "प्रवेश का वर्ष"],
  startButton: ["Start", "शुरू करें"],
  saveChoices: ["Save choices", "विकल्प सहेजें"],
  collects: ["What the form may ask", "आवेदन पत्र क्या पूछ सकता है"],
  continueButton: ["Continue", "आगे बढ़ें"],
  nothingTitle: ["Nothing was found", "कुछ नहीं मिला"],
  nothing: ["There is nothing here for your account.", "आपके खाते के लिए यहाँ कुछ नहीं है।"],
  account: ["Go to your account", "अपने खाते पर जाएँ"],
  of: ["{n} of {total}", "{total} में से {n}"],
  save: ["Save and continue", "सहेजें और आगे बढ़ें"],
  back: ["Back", "पीछे"],
  sections: ["All sections", "सभी भाग"],
  missingMark: ["has a missing answer", "में उत्तर बाकी है"],
  checkLink: ["Check and send", "जाँचें और भेजें"],
  changeChoices: ["Change programme choices", "पाठ्यक्रम के विकल्प बदलें"],
  optional: ["You can leave this empty.", "इसे खाली छोड़ सकते हैं।"],
  subject: ["Subject", "विषय"],
  marks: ["Marks", "अंक"],
  outOf: ["Out of", "पूर्णांक"],
  addSubject: ["Add a subject", "विषय जोड़ें"],
  subjectN: ["Subject {n}", "विषय {n}"],
  marksN: ["Marks, subject {n}", "अंक, विषय {n}"],
  outOfN: ["Out of, subject {n}", "पूर्णांक, विषय {n}"],
  lockedNote: ["This was sent with another application. To change it, ask the admissions office.", "यह दूसरे आवेदन के साथ भेजा जा चुका है। बदलने के लिए प्रवेश कार्यालय से पूछें।"],
  unreadable: ["We could not read what was saved here. Please type it again.", "यहाँ सहेजा गया उत्तर पढ़ा नहीं जा सका। कृपया दोबारा लिखें।"],
  took: ["We took out an Aadhaar number. Please never send it to us.", "हमने एक आधार नंबर हटा दिया है। कृपया इसे हमें कभी न भेजें।"],
  saving: ["Saving", "सहेजा जा रहा है"],
  saved: ["Saved", "सहेज लिया"],
  offline: ["Not saved yet. Trying again when you are online.", "अभी सहेजा नहीं गया। इंटरनेट आते ही दोबारा कोशिश होगी।"],
  sessionEnded: ["You have been signed out. Not saved yet. What you typed stays on this page.", "आप साइन आउट हो गए हैं। अभी सहेजा नहीं गया। आपने जो लिखा है वह इस पेज पर बना हुआ है।"],
  signInAgain: ["Sign in again (opens a new tab)", "फिर से साइन इन करें (नया टैब खुलेगा)"],
  checkTitle: ["Check the application", "आवेदन जाँचें"],
  left: ["{n} answers are left. Fill them in, then send the application.", "{n} उत्तर बाकी हैं। उन्हें भरें, फिर आवेदन भेजें।"],
  oneLeft: ["1 answer is left. Fill it in, then send the application.", "1 उत्तर बाकी है। उसे भरें, फिर आवेदन भेजें।"],
  missing: ["Still to fill", "अभी भरना बाकी है"],
  notAnswered: ["Not answered", "उत्तर नहीं दिया"],
  noChange: ["You cannot change your answers after you send it. To ask for a change, contact the admissions office.", "भेजने के बाद आप अपने उत्तर बदल नहीं सकते। बदलाव के लिए प्रवेश कार्यालय से संपर्क करें।"],
  send: ["Send application", "आवेदन भेजें"],
  sentTitle: ["The application is sent", "आवेदन भेज दिया गया है"],
  closedDraft: ["Applications for this year are closed. This application was not sent and can no longer be changed. Ask the admissions office.", "इस वर्ष के आवेदन बंद हो गए हैं। यह आवेदन भेजा नहीं गया और अब बदला नहीं जा सकता। प्रवेश कार्यालय से पूछें।"],
  programmeClosed: ["A programme you chose no longer takes applications. Change your choices, or ask the admissions office.", "आपके चुने एक पाठ्यक्रम में अब आवेदन नहीं लिए जाते। विकल्प बदलें, या प्रवेश कार्यालय से पूछें।"],
} satisfies Record<string, Pair>;

export type TextKey = keyof typeof T;
export function at(lang: Lang, key: TextKey, vars: Record<string, string | number> = {}): string {
  const text: string = T[key][lang === "hi" ? 1 : 0];
  return Object.entries(vars).reduce((s, [k, v]) => s.replace(`{${k}}`, String(v)), text);
}

// Why one answer was not saved.
const FIELD = {
  bad_value: ["Not saved. Check what you typed.", "सहेजा नहीं गया। आपने जो लिखा है उसे जाँचें।"],
  bad_phone: ["Not saved. Enter a 10 digit mobile number.", "सहेजा नहीं गया। 10 अंकों का मोबाइल नंबर लिखें।"],
  bad_email: ["Not saved. Enter an email address, like name@example.com.", "सहेजा नहीं गया। ईमेल पता लिखें, जैसे name@example.com।"],
  bad_year: ["Not saved. Enter a year in four digits, like 2025.", "सहेजा नहीं गया। चार अंकों में वर्ष लिखें, जैसे 2025।"],
  bad_percent: ["Not saved. Enter a percentage from 0 to 100, like 87.5.", "सहेजा नहीं गया। 0 से 100 तक प्रतिशत लिखें, जैसे 87.5।"],
  bad_amount: ["Not saved. Enter a number in digits only.", "सहेजा नहीं गया। केवल अंकों में संख्या लिखें।"],
  too_long: ["Not saved. This is too long. Make it shorter.", "सहेजा नहीं गया। यह बहुत लंबा है। इसे छोटा करें।"],
  aadhaar: ["Not saved. Please never send us your Aadhaar number.", "सहेजा नहीं गया। कृपया अपना आधार नंबर हमें कभी न भेजें।"],
  subject_name: ["Not saved. Each row with marks needs a subject name.", "सहेजा नहीं गया। अंक वाली हर पंक्ति में विषय का नाम लिखें।"],
  too_many: ["Not saved. You can give at most twelve subjects.", "सहेजा नहीं गया। अधिकतम बारह विषय दे सकते हैं।"],
  locked: ["Not saved. This was sent with another application. Ask the admissions office to change it.", "सहेजा नहीं गया। यह दूसरे आवेदन के साथ भेजा जा चुका है। बदलने के लिए प्रवेश कार्यालय से पूछें।"],
  unknown_field: ["Not saved. The form has changed. Open the page again.", "सहेजा नहीं गया। आवेदन पत्र बदल गया है। पेज दोबारा खोलें।"],
  failed: ["Not saved. Try again.", "सहेजा नहीं गया। दोबारा कोशिश करें।"],
} satisfies Record<string, Pair>;

const BY_TYPE: Partial<Record<FieldType, keyof typeof FIELD>> = { phone: "bad_phone", email: "bad_email", year: "bad_year", percent: "bad_percent", amount: "bad_amount", number: "bad_amount" };

export function fieldError(lang: Lang, code: string, type: FieldType): string {
  const key = (code === "bad_value" ? (BY_TYPE[type] ?? "bad_value") : code) as keyof typeof FIELD;
  return (FIELD[key] ?? FIELD.failed)[lang === "hi" ? 1 : 0];
}

// Why a whole action was refused.
const WHOLE = {
  no_access: ["There is nothing here for your account.", "आपके खाते के लिए यहाँ कुछ नहीं है।"],
  already_submitted: ["This application was already sent. It cannot be changed.", "यह आवेदन पहले ही भेजा जा चुका है। इसे बदला नहीं जा सकता।"],
  consent_needed: ["That was not saved or sent. We need your agreement first.", "यह सहेजा या भेजा नहीं गया। पहले हमें आपकी सहमति चाहिए।"],
  closed: ["Applications are closed, so this was not saved.", "आवेदन बंद हो गए हैं, इसलिए यह सहेजा नहीं गया।"],
  programme_closed: ["A programme you chose no longer takes applications.", "आपके चुने एक पाठ्यक्रम में अब आवेदन नहीं लिए जाते।"],
  bad_choice: ["Choose a first choice. Each choice must be a different programme.", "पहला विकल्प चुनें। हर विकल्प अलग पाठ्यक्रम होना चाहिए।"],
  duplicate: ["There is already an application with one of these choices.", "इनमें से किसी विकल्प के साथ आवेदन पहले से है।"],
  incomplete: ["Some answers are still missing. Fill them in, then send.", "कुछ उत्तर अभी बाकी हैं। उन्हें भरें, फिर भेजें।"],
  unknown_field: ["Not saved. The form has changed. Open the page again.", "सहेजा नहीं गया। आवेदन पत्र बदल गया है। पेज दोबारा खोलें।"],
  forbidden: ["You cannot change that.", "आप इसे नहीं बदल सकते।"],
  failed: ["That did not work, and your last changes may not be saved. Check them and try again.", "यह नहीं हो सका, और आपके आखिरी बदलाव शायद सहेजे नहीं गए। उन्हें जाँचें और दोबारा कोशिश करें।"],
  // Consent.
  not_adult: ["We could not record this. Our records do not show that you are 18. Ask the admissions office.", "यह दर्ज नहीं हो सका। हमारे रिकॉर्ड में आप 18 साल के नहीं दिखते। प्रवेश कार्यालय से पूछें।"],
  child_is_adult: ["Your child is now 18 and decides for themselves. Ask the admissions office.", "आपका बच्चा अब 18 साल का है और अपने फ़ैसले खुद लेता है। प्रवेश कार्यालय से पूछें।"],
  not_verified: ["Finish confirming that you are an adult first.", "पहले यह पुष्टि पूरी करें कि आप वयस्क हैं।"],
  notice_changed: ["The notice has changed. Please read it again.", "सूचना बदल गई है। कृपया इसे दोबारा पढ़ें।"],
  needs_box: ["Tick the box to go on.", "आगे बढ़ने के लिए बॉक्स पर निशान लगाएँ।"],
} satisfies Record<string, Pair>;

/** The sentence for a code in the address; an unknown code says nothing. */
export function wholeError(lang: Lang, code: string | undefined): string | null {
  return code && Object.hasOwn(WHOLE, code) ? WHOLE[code as keyof typeof WHOLE][lang === "hi" ? 1 : 0] : null;
}
