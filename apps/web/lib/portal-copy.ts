import { AADHAAR_MARKER } from "@newage/core/aadhaar";
import type { Lang } from "./messages";

// The words of the applicant portal of R2-M3: the steps, the messages, the view of a linked parent and ending it. English and Hindi side by side.

type Pair = readonly [string, string];

const T = {
  linkApplication: ["My application", "मेरा आवेदन"],
  linkPayments: ["Payments", "भुगतान"],
  linkMessages: ["Messages", "संदेश"],
  linkPrivacy: ["Privacy", "गोपनीयता"],
  linksLabel: ["Your pages", "आपके पेज"],

  step_enquiry: ["Enquiry", "पूछताछ"],
  step_verified: ["Verified", "पुष्टि हुई"],
  step_application: ["Application", "आवेदन"],
  step_fee_paid: ["Fee paid", "फ़ीस भरी गई"],
  step_documents: ["Documents", "दस्तावेज़"],
  step_review: ["Review", "समीक्षा"],
  step_offer: ["Offer", "प्रवेश का प्रस्ताव"],
  step_accepted: ["Accepted", "प्रस्ताव स्वीकार"],
  step_fee_received: ["Fee received", "फ़ीस मिल गई"],
  step_checks: ["Checks complete", "जाँच पूरी"],
  step_confirmed: ["Admission confirmed", "प्रवेश पक्का"],
  // What the open step is called while it is waited on: its own name says it is done.
  now_accepted: ["Your answer", "आपका जवाब"],
  now_checks: ["Last checks", "आखिरी जाँच"],
  now_confirmed: ["Confirming the admission", "प्रवेश की पुष्टि"],
  now: ["Now", "अभी"],
  stateDone: ["Done", "हो गया"],
  stateLater: ["Later", "आगे"],

  nextDraft: ["Finish the form and send it.", "आवेदन पत्र पूरा करें और भेजें।"],
  // True whoever ended it: a consent taken back, or a parent's that ended at 18.
  nextAgree: ["This application is on hold until you give your agreement. Read what you agree to, then agree.", "जब तक आप अपनी सहमति नहीं देते, यह आवेदन रुका रहेगा। पढ़ें कि आप किस पर सहमत होते हैं, फिर सहमति दें।"],
  nextAgreeSent: ["To go on, and to send documents, we need your agreement. Read what you agree to, then agree.", "आगे बढ़ने और दस्तावेज़ भेजने के लिए हमें आपकी सहमति चाहिए। पढ़ें कि आप किस पर सहमत होते हैं, फिर सहमति दें।"],
  agree: ["Read and agree", "पढ़ें और सहमति दें"],
  agreeBelow: ["To go on with the application, read and agree again below.", "आवेदन आगे बढ़ाने के लिए नीचे पढ़ें और फिर से सहमति दें।"],
  nextFee: ["The application is sent. The application fee is due. It cannot be paid here yet: ask the admissions office how to pay.", "आवेदन भेज दिया गया है। आवेदन फ़ीस बाकी है। अभी इसे यहाँ नहीं भरा जा सकता: भरने का तरीका प्रवेश कार्यालय से पूछें।"],
  nextDocuments: ["The college checks the documents next. It will tell you if it needs anything.", "अब कॉलेज दस्तावेज़ जाँचेगा। कुछ चाहिए होगा तो वह आपको बताएगा।"],
  nextReview: ["The college is looking at the application. It will tell you what it decides.", "कॉलेज आवेदन देख रहा है। वह अपना फ़ैसला आपको बताएगा।"],
  nextAccept: ["The college has offered a place. To accept it, tell the admissions office.", "कॉलेज ने प्रवेश का प्रस्ताव दिया है। स्वीकार करने के लिए प्रवेश कार्यालय को बताएँ।"],
  answerBy: ["Answer by {date}.", "{date} तक जवाब दें।"],
  nextAdmissionFee: ["The admission fee is due. It cannot be paid here yet: ask the admissions office how to pay.", "प्रवेश फ़ीस बाकी है। अभी इसे यहाँ नहीं भरा जा सकता: भरने का तरीका प्रवेश कार्यालय से पूछें।"],
  nextChecks: ["The college is making its last checks.", "कॉलेज आखिरी जाँच कर रहा है।"],
  nextConfirm: ["The checks are done. The college now confirms the admission.", "जाँच पूरी हो गई है। अब कॉलेज प्रवेश पक्का करेगा।"],
  confirmed: ["The admission is confirmed.", "प्रवेश पक्का हो गया है।"],
  withdrawn: ["This application was withdrawn.", "यह आवेदन वापस ले लिया गया है।"],
  withdrawnOn: ["This application was withdrawn on {date}.", "यह आवेदन {date} को वापस ले लिया गया।"],

  messagesTitle: ["Messages", "संदेश"],
  you: ["You", "आप"],
  college: ["The college", "कॉलेज"],
  noMessages: ["No messages yet.", "अभी कोई संदेश नहीं है।"],
  unopened: ["This message could not be opened.", "यह संदेश खोला नहीं जा सका।"],
  howToAnswer: ["You cannot write here. To answer, reply to the college's message on your phone, or call or email the admissions office.", "यहाँ लिखा नहीं जा सकता। जवाब देने के लिए अपने फ़ोन पर कॉलेज के संदेश का उत्तर दें, या प्रवेश कार्यालय को फ़ोन या ईमेल करें।"],
  switchChild: ["Switch child", "बच्चा बदलें"],

  feesDue: ["Fees due", "बाकी फ़ीस"],
  paid: ["Payments", "भुगतान"],
  offer: ["Offer", "प्रवेश का प्रस्ताव"],
  nothingYet: ["Nothing is due or paid yet, and there is no offer.", "अभी न कोई फ़ीस बाकी है, न कोई भुगतान हुआ है, और न कोई प्रस्ताव है।"],
  application_fee: ["Application fee", "आवेदन फ़ीस"],
  admission_fee: ["Admission fee", "प्रवेश फ़ीस"],
  dueBy: ["Due by {date}.", "{date} तक भरनी है।"],
  askToPay: ["Fees cannot be paid here yet: ask the admissions office how to pay.", "अभी फ़ीस यहाँ नहीं भरी जा सकती: भरने का तरीका प्रवेश कार्यालय से पूछें।"],
  refunded: ["Refunded", "लौटा दी गई"],
  offer_issued: ["Waiting for an answer", "जवाब का इंतज़ार है"],
  offer_accepted: ["Accepted", "स्वीकार किया गया"],
  offer_declined: ["Declined", "अस्वीकार किया गया"],
  offer_lapsed: ["Lapsed", "समय निकल गया"],
  offer_withdrawn: ["Withdrawn", "वापस लिया गया"],
  letter: ["There is an offer letter. It cannot be opened here yet.", "प्रस्ताव पत्र बन चुका है। अभी उसे यहाँ खोला नहीं जा सकता।"],

  parentTitle: ["Your parent or guardian", "आपके माता-पिता या अभिभावक"],
  removeSummary: ["Remove their access", "उनकी पहुँच हटाएँ"],
  removeWhat: ["They will no longer see your name, reference number, fees, payments or offer, and can no longer pay fees for you here. You cannot undo this here.", "इसके बाद वे आपका नाम, संदर्भ संख्या, फ़ीस, भुगतान या प्रस्ताव नहीं देख सकेंगे, और यहाँ आपकी फ़ीस नहीं भर सकेंगे। इसे यहाँ से वापस नहीं किया जा सकता।"],
  removeButton: ["Remove access", "पहुँच हटाएँ"],
  removed: ["Done. Your parent or guardian can no longer see anything here.", "हो गया। आपके माता-पिता या अभिभावक अब यहाँ कुछ नहीं देख सकते।"],
  removeNone: ["There was no access to remove.", "हटाने के लिए कोई पहुँच नहीं थी।"],
  removeDenied: ["You cannot change that.", "आप इसे नहीं बदल सकते।"],
  removeFailed: ["That did not work. Try again in a few minutes.", "यह नहीं हो सका। कुछ मिनट बाद दोबारा कोशिश करें।"],
} satisfies Record<string, Pair>;

export type PortalKey = keyof typeof T;
export function pt(lang: Lang, key: PortalKey, vars: Record<string, string> = {}): string {
  const text: string = T[key][lang === "hi" ? 1 : 0];
  return Object.entries(vars).reduce((s, [k, v]) => s.replace(`{${k}}`, v), text);
}

/** Stored text as a person reads it: the marker left where an Aadhaar number was taken out is said in Hindi on Hindi pages. The stored text stays. */
export const readText = (text: string, lang: Lang): string => (lang === "hi" ? text.replaceAll(AADHAAR_MARKER, "[आधार हटाया गया]") : text);
