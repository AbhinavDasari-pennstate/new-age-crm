import { DOCUMENT_TYPES } from "@newage/core/documents-client";
import { copy as documents } from "./documents-copy";
import type { MESSAGE_CODES, RejectionCode } from "./scrutiny";
import type { Lang } from "./messages";

// Every word of the officer's scrutiny pages, English and Hindi. The names of the documents come from documents-copy.ts.
// The Hindi wants a native reader before a college sees it (plan/followups.md).
type Pair = readonly [string, string];

const C = {
  nav: ["Document scrutiny", "दस्तावेज़ जाँच"],
  navShort: ["Scrutiny", "जाँच"],
  title: ["Document scrutiny", "दस्तावेज़ जाँच"],
  noAccess: ["You cannot open document scrutiny.", "आप दस्तावेज़ जाँच नहीं खोल सकते।"],
  unfinished: ["Finish the authenticator step to check documents.", "दस्तावेज़ जाँचने के लिए ऑथेंटिकेटर सेट करें।"],
  finishStep: ["Finish the authenticator step", "ऑथेंटिकेटर सेट करें"],
  inQueue: ["In queue", "जाँच बाकी"],
  waiting: ["Waiting for the applicant", "आवेदक का इंतज़ार"],
  lists: ["Which applications", "कौन से आवेदन"],
  oldestFigure: ["Oldest waiting", "सबसे पुराना इंतज़ार"],
  verifiedToday: ["Verified today", "आज जाँचे गए"],
  askedToday: ["Asked for today", "आज माँगे गए"],
  median: ["Typical time to finish", "पूरा करने का आम समय"],
  noneYet: ["None yet", "अभी नहीं"],
  noneWaiting: ["None", "कोई नहीं"],
  figures: ["In brief", "संक्षेप में"],
  start: ["Start with the oldest", "सबसे पुराने से शुरू करें"],
  programme: ["Programme", "कार्यक्रम"],
  any: ["All my programmes", "मेरे सभी कार्यक्रम"],
  show: ["Show", "दिखाएँ"],
  emptyQueue: ["Nothing is waiting for you.", "आपके लिए अभी कुछ बाकी नहीं है।"],
  emptyWaiting: ["Nobody is being waited for.", "अभी किसी आवेदक का इंतज़ार नहीं है।"],
  emptyFiltered: ["Nothing here for this programme.", "इस कार्यक्रम में अभी कुछ नहीं है।"],
  lastDone: ["That was the last one. Nothing is waiting for you.", "वह आख़िरी था। अब कुछ बाकी नहीं है।"],
  since: ["Since {date}", "{date} से"],
  toCheck: ["{n} to check", "{n} जाँचने हैं"],
  toAsk: ["{n} to ask for", "{n} माँगने हैं"],
  ready: ["Ready to finish", "पूरा करने के लिए तैयार"],
  waitRow: ["Waiting for the applicant", "आवेदक का इंतज़ार"],
  under18: ["Under 18", "18 से कम उम्र"],
  noNumber: ["No number yet", "अभी संख्या नहीं"],
  noName: ["No name yet", "अभी नाम नहीं"],
  prev: ["Previous", "पिछला"],
  nextPage: ["Next", "अगला"],
  back: ["Back to the queue", "सूची पर वापस"],

  closed: ["This application has left your queue.", "यह आवेदन अब आपकी सूची में नहीं है।"],
  notYours: ["You cannot open this application.", "आप यह आवेदन नहीं खोल सकते।"],
  quotaOf: ["{quota} quota", "{quota} कोटा"],
  documents: ["Documents", "दस्तावेज़"],
  whatNext: ["What to do next", "अब क्या करें"],
  optional: ["optional", "वैकल्पिक"],
  stateToCheck: ["To check", "जाँचना है"],
  stateVerified: ["Verified", "जाँचा गया"],
  stateRejected: ["Rejected: {reason}", "लौटाया गया: {reason}"],
  stateNotSent: ["Not sent", "नहीं भेजा गया"],
  stateNotSentOptional: ["Not sent, optional", "नहीं भेजा गया, वैकल्पिक"],
  stateScanning: ["A file is being scanned", "फ़ाइल की जाँच चल रही है"],
  stateAsked: ["Asked for", "माँगा गया"],
  file: ["The file", "फ़ाइल"],
  openAlone: ["Open on its own", "अलग से खोलें"],
  nothingSent: ["Nothing has been sent for this document.", "इस दस्तावेज़ के लिए कुछ नहीं भेजा गया है।"],
  scanning: ["A new file is being scanned. It will be here shortly.", "नई फ़ाइल जाँची जा रही है। कुछ देर में यहाँ दिखेगी।"],
  newerToo: ["A newer file is being scanned.", "एक नई फ़ाइल की जाँच चल रही है।"],
  noStore: ["Files cannot be opened on this server yet. Ask your administrator.", "इस सर्वर पर अभी फ़ाइलें नहीं खुल सकतीं। अपने एडमिन से पूछें।"],
  cannotShow: ["This file could not be shown. Load the page again.", "यह फ़ाइल नहीं दिख सकी। पेज दोबारा खोलें।"],
  fileRefused: ["You cannot open this file.", "आप यह फ़ाइल नहीं खोल सकते।"],
  fileTitle: ["{name}, as sent by the applicant", "{name}, आवेदक की भेजी हुई"],
  issuer: ["Issuer verified: {issuer} (from DigiLocker)", "जारी करने वाले से सत्यापित: {issuer} (DigiLocker से)"],
  issuerPlain: ["Issuer verified (from DigiLocker)", "जारी करने वाले से सत्यापित (DigiLocker से)"],
  decidedBy: ["{what} by {name} on {date}", "{what}: {name} ने {date} को"],
  someone: ["someone else", "किसी और"],
  written: ["What the applicant wrote", "आवेदक ने क्या लिखा"],
  nameLabel: ["Name on the enquiry", "पूछताछ में दिया नाम"],
  dobLabel: ["Date of birth", "जन्म तारीख़"],
  notWritten: ["Not written", "नहीं लिखा"],
  onlyScrutiny: ["Shown to the scrutiny officer only", "केवल जाँच अधिकारी को दिखता है"],
  unreadable: ["Could not be opened", "खोला नहीं जा सका"],
  verify: ["Verify", "सही है"],
  reject: ["Reject", "लौटाएँ"],
  reason: ["Reason", "कारण"],
  chooseReason: ["Choose a reason", "कारण चुनें"],
  words: ["In your own words", "अपने शब्दों में"],
  wordsHint: ['Needed when the reason is "Another reason". Up to 200 characters. The applicant reads this.', "'कोई और कारण' के लिए ज़रूरी। 200 अक्षर तक। आवेदक इसे पढ़ेगा।"],
  confirmReject: ["Reject this file", "यह फ़ाइल लौटाएँ"],
  decide: ["Decide on this file", "इस फ़ाइल पर फ़ैसला"],
  drop: ["No longer needed", "अब ज़रूरत नहीं"],
  askedLine: ["Asked on {date}: {reason}.", "{date} को माँगा गया: {reason}।"],
  ask: ["Ask the applicant", "आवेदक से माँगें"],
  askHeading: ["Ask for documents", "दस्तावेज़ माँगें"],
  complete: ["Documents complete", "दस्तावेज़ पूरे हैं"],
  completeHeading: ["All mandatory documents are verified", "सभी ज़रूरी दस्तावेज़ जाँच लिए गए हैं"],
  waitingHere: ["Nothing to do now. The applicant has been asked, and it comes back when they send a file.", "अभी कुछ नहीं करना है। आवेदक से माँग लिया गया है, फ़ाइल आने पर आवेदन वापस आएगा।"],
  waitingScan: ["Nothing to do now. A file is still being scanned.", "अभी कुछ नहीं करना है। एक फ़ाइल की जाँच चल रही है।"],
  reopened: ["Documents are complete. Rejecting a file opens them again.", "दस्तावेज़ पूरे हो चुके हैं। फ़ाइल लौटाने पर जाँच फिर खुलेगी।"],
  nextApp: ["Next application", "अगला आवेदन"],
  keysOn: ["Letter keys: on", "अक्षर कुंजियाँ: चालू"],
  keysOff: ["Letter keys: off", "अक्षर कुंजियाँ: बंद"],
  keysHint: ["V verify, R reject, A ask, C complete, N next", "V सही, R लौटाएँ, A माँगें, C पूरा, N अगला"],

  // What the database answered to the last action. {name} is a document.
  didVerified: ["{name}: verified.", "{name}: सही मान लिया गया।"],
  didRejected: ["{name}: rejected. The applicant is told only when you ask them.", "{name}: लौटाया गया। आवेदक को तभी पता चलेगा जब आप माँगेंगे।"],
  didReopened: ["{name}: rejected. Its documents are open again. The applicant is told only when you ask them.", "{name}: लौटाया गया। इस आवेदन की दस्तावेज़ जाँच फिर खुल गई है। आवेदक को तभी पता चलेगा जब आप माँगेंगे।"],
  didDropped: ["{name}: no longer asked for.", "{name}: अब नहीं माँगा जा रहा।"],
  didAsked: ["Asked for {n} documents.", "{n} दस्तावेज़ माँगे गए।"],
  didAskedOne: ["Asked for 1 document.", "1 दस्तावेज़ माँगा गया।"],
  didFinished: ["Documents complete for that application.", "उस आवेदन के दस्तावेज़ पूरे हो गए।"],
  onLast: ["On the last application:", "पिछले आवेदन पर:"],

  errChangedDecided: ["{who} had already {what} this file. Your choice was not saved.", "{who} ने पहले ही यह फ़ाइल {what}। आपका चुनाव सेव नहीं हुआ।"],
  errChangedNew: ["The applicant sent a new file. Nothing was decided on it, look at it again.", "आवेदक ने नई फ़ाइल भेजी है। उस पर कुछ तय नहीं हुआ, उसे दोबारा देखें।"],
  errChangedGone: ["The applicant took this file back. Nothing was decided.", "आवेदक ने यह फ़ाइल वापस ले ली। कुछ तय नहीं हुआ।"],
  verbVerified: ["verified", "सही मान ली"],
  verbRejected: ["rejected", "लौटा दी"],
  errNotReady: ["That file is still being scanned. Nothing was changed.", "उस फ़ाइल की जाँच चल रही है। कुछ नहीं बदला।"],
  errClosed: ["That application has left your queue. Nothing was changed.", "वह आवेदन अब आपकी सूची में नहीं है। कुछ नहीं बदला।"],
  errNoAccess: ["You cannot work on that application. Nothing was changed.", "आप उस आवेदन पर काम नहीं कर सकते। कुछ नहीं बदला।"],
  errReason: ["Choose a reason.", "कारण चुनें।"],
  errWords: ["Write what is wrong, up to 200 characters. Nothing was rejected.", "क्या गलत है, 200 अक्षरों तक लिखें। कुछ नहीं लौटाया गया।"],
  errAadhaar: ["Your words hold what looks like an Aadhaar number. Take it out. Nothing was rejected.", "आपके शब्दों में आधार नंबर जैसा कुछ है। उसे हटाएँ। कुछ नहीं लौटाया गया।"],
  errTick: ["Tick at least one document. Nothing was asked.", "कम से कम एक दस्तावेज़ चुनें। कुछ नहीं माँगा गया।"],
  errNothingNew: ["These are already asked for. No second message was sent.", "ये पहले ही माँगे जा चुके हैं। दूसरा संदेश नहीं भेजा गया।"],
  errNotAsked: ["That was no longer being asked for. Nothing was changed.", "वह अब माँगा नहीं जा रहा था। कुछ नहीं बदला।"],
  errIncomplete: ["Not complete yet. Something is still to be checked, asked for or received.", "अभी पूरा नहीं है। कुछ जाँचना, माँगना या मिलना बाकी है।"],
  errFailed: ["That did not go through. Nothing was changed; try again.", "यह नहीं हो पाया। कुछ नहीं बदला, दोबारा कोशिश करें।"],
} satisfies Record<string, Pair>;

export type ScrutinyKey = keyof typeof C;

export const st = (lang: Lang) => (key: ScrutinyKey, values: Record<string, string | number> = {}): string =>
  C[key][lang === "hi" ? 1 : 0].replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));

export const REASONS: Record<RejectionCode | "missing", Pair> = {
  cut_off: ["Part of the page is cut off", "पन्ने का कुछ हिस्सा कटा है"],
  unclear: ["Not clear enough to read", "पढ़ने लायक साफ़ नहीं है"],
  wrong_document: ["This is a different document", "यह कोई और दस्तावेज़ है"],
  wrong_person: ["It belongs to someone else", "यह किसी और का है"],
  pages_missing: ["Pages are missing", "कुछ पन्ने नहीं हैं"],
  out_of_date: ["Out of date", "पुराना हो चुका है"],
  other: ["Another reason", "कोई और कारण"],
  missing: ["Not sent", "नहीं भेजा गया"],
};

export const reasonName = (lang: Lang, code: string): string => {
  const pair = Object.hasOwn(REASONS, code) ? REASONS[code as keyof typeof REASONS] : REASONS.other;
  return pair[lang === "hi" ? 1 : 0];
};

// What became of the one message after asking. The task stands whatever it says.
const MESSAGES: Record<(typeof MESSAGE_CODES)[number] | "other", Pair> = {
  queued: ["A message to the applicant is waiting to go.", "आवेदक को संदेश भेजा जाना है।"],
  no_template: ["No message was sent, because the college has no registered message for this yet.", "कोई संदेश नहीं गया, क्योंकि कॉलेज का इसके लिए अभी कोई पंजीकृत संदेश नहीं है।"],
  template_unavailable: ["No message was sent, because the college's message for this is switched off.", "कोई संदेश नहीं गया, क्योंकि कॉलेज का यह संदेश बंद है।"],
  template_unregistered: ["No message was sent, because the college's message for this is not registered yet.", "कोई संदेश नहीं गया, क्योंकि कॉलेज का यह संदेश अभी पंजीकृत नहीं है।"],
  lead_unavailable: ["No message was sent, because this person cannot be contacted now.", "कोई संदेश नहीं गया, क्योंकि अभी इस व्यक्ति से संपर्क नहीं किया जा सकता।"],
  no_contact: ["No message was sent, because there is no number or email address for it.", "कोई संदेश नहीं गया, क्योंकि इसके लिए कोई नंबर या ईमेल नहीं है।"],
  marketing_blocked: ["No message was sent, because messages to this person are blocked.", "कोई संदेश नहीं गया, क्योंकि इस व्यक्ति को संदेश भेजना बंद है।"],
  minor_marketing: ["No message was sent, because of the rule for people under 18.", "18 से कम उम्र के नियम के कारण कोई संदेश नहीं गया।"],
  withdrawn: ["No message was sent, because the applicant withdrew consent for it.", "कोई संदेश नहीं गया, क्योंकि आवेदक ने इसकी सहमति वापस ले ली है।"],
  no_opt_in: ["No message was sent, because the applicant has not agreed to it.", "कोई संदेश नहीं गया, क्योंकि आवेदक ने इसकी सहमति नहीं दी है।"],
  no_opt_in_for_number: ["No message was sent, because consent was given for a different number or address.", "कोई संदेश नहीं गया, क्योंकि सहमति किसी दूसरे नंबर या पते के लिए दी गई थी।"],
  other: ["No message was sent.", "कोई संदेश नहीं गया।"],
};

export const messageLine = (lang: Lang, code: string | null | undefined): string => {
  const pair = code && Object.hasOwn(MESSAGES, code) ? MESSAGES[code as keyof typeof MESSAGES] : MESSAGES.other;
  return pair[lang === "hi" ? 1 : 0];
};

/** The message of an open request, as it stands now. */
export const sentLine = (lang: Lang, state: "queued" | "sent" | "failed" | "none", code: string | null): string => {
  if (state === "none") return messageLine(lang, code);
  if (state === "queued") return messageLine(lang, "queued");
  return state === "sent" ? (lang === "hi" ? "संदेश भेज दिया गया।" : "The message was sent.") : lang === "hi" ? "संदेश उन तक नहीं पहुँचा।" : "The message did not reach them.";
};

const ERRORS: Record<string, ScrutinyKey> = {
  not_ready: "errNotReady", closed: "errClosed", no_access: "errNoAccess", reason: "errReason", words: "errWords", aadhaar: "errAadhaar",
  tick: "errTick", nothing_new: "errNothingNew", not_asked: "errNotAsked", incomplete: "errIncomplete", failed: "errFailed",
};

/**
 * The line after an action, from the codes in the address. Both come from our own lists: nothing from the address is shown.
 * "changed" is not here: the page says it, from what it has just read.
 */
export function noticeLines(lang: Lang, get: (k: string) => string): { done: string | null; error: string | null } {
  const t = st(lang);
  const type = DOCUMENT_TYPES.find((d) => d === get("of"));
  const name = type ? documents(lang).names[type] : "";
  const n = /^\d{1,2}$/.test(get("n")) ? Number(get("n")) : 0;
  const done = get("done");
  let line =
    done === "verified" && name ? t("didVerified", { name })
    : done === "rejected" && name ? t("didRejected", { name })
    : done === "reopened" && name ? t("didReopened", { name })
    : done === "dropped" && name ? t("didDropped", { name })
    : done === "asked" && n > 0 ? `${n === 1 ? t("didAskedOne") : t("didAsked", { n })} ${messageLine(lang, get("msg"))}`
    : done === "finished" ? t("didFinished")
    : null;
  if (line && get("last") === "1" && done === "asked") line = `${t("onLast")} ${line}`;
  const error = get("error");
  return { done: line, error: Object.hasOwn(ERRORS, error) ? t(ERRORS[error]!) : null };
}
