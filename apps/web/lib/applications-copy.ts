import { OPTION_WORDS } from "@newage/core/forms";
import { QUOTAS, type ApplicationStatus } from "./applications";
import type { Lang } from "./messages";

// Every word of the staff list of applications, and the one line about accessibility on a lead record, English and Hindi.
type Pair = readonly [string, string];

const C = {
  title: ["Applications", "आवेदन"],
  count: ["{n} applications", "{n} आवेदन"],
  countOne: ["1 application", "1 आवेदन"],
  noAccess: ["You cannot see applications.", "आप आवेदन नहीं देख सकते।"],
  unfinished: ["Finish the authenticator step to see applications.", "आवेदन देखने के लिए ऑथेंटिकेटर सेट करें।"],
  finish: ["Finish the authenticator step", "ऑथेंटिकेटर सेट करें"],
  categoryRefused: ["You cannot filter by category.", "आप श्रेणी से आवेदन नहीं छाँट सकते।"],
  searchEndedAll: ["Your search has ended. This is the full list.", "आपकी खोज समाप्त हो गई है। यह पूरी सूची है।"],
  searchEndedFiltered: ["Your search has ended. Your other filters are still on.", "आपकी खोज समाप्त हो गई है। आपके बाकी फ़िल्टर अभी भी लगे हैं।"],
  byStatus: ["Applications by status", "स्थिति के अनुसार आवेदन"],
  all: ["All", "सभी"],
  drafts: ["Drafts", "मसौदे"],
  awaitingFee: ["Submitted, awaiting fee", "जमा, शुल्क बाकी"],
  awaitingScrutiny: ["Paid, awaiting scrutiny", "शुल्क मिला, जाँच बाकी"],
  search: ["Application number or enquiry reference", "आवेदन संख्या या पूछताछ संदर्भ"],
  searchGo: ["Search", "खोजें"],
  filters: ["Filters", "फ़िल्टर"],
  programme: ["Programme", "कार्यक्रम"],
  intake: ["Year of admission", "प्रवेश का वर्ष"],
  quota: ["Quota", "कोटा"],
  quotaOf: ["{quota} quota", "{quota} कोटा"],
  under18: ["Under 18", "18 से कम उम्र"],
  category: ["Category", "श्रेणी"],
  supernumerary: ["Supernumerary", "अधिसंख्य"],
  any: ["Any", "कोई भी"],
  yes: ["Yes", "हाँ"],
  no: ["No", "नहीं"],
  apply: ["Apply filters", "फ़िल्टर लगाएँ"],
  clear: ["Clear", "साफ़ करें"],
  none: ["No applications yet.", "अभी कोई आवेदन नहीं है।"],
  noNumberMatch: ["No application has this number or reference.", "इस संख्या या संदर्भ का कोई आवेदन नहीं मिला।"],
  noMatch: ["No applications match these filters.", "इन फ़िल्टर से कोई आवेदन नहीं मिला।"],
  noNumber: ["No number yet", "अभी संख्या नहीं"],
  noName: ["No name yet", "अभी नाम नहीं"],
  unassigned: ["Unassigned", "किसी को नहीं सौंपा"],
  prev: ["Previous", "पिछला"],
  next: ["Next", "अगला"],
  showing: ["Showing {from}-{to} of {total}", "{total} में से {from}-{to} दिख रहे हैं"],
  needsSupport: ["Needs accessibility support", "सुगम्यता सहायता चाहिए"],
} satisfies Record<string, Pair>;

const STATUS: Record<ApplicationStatus, Pair> = {
  draft: ["Draft", "मसौदा"],
  submitted: ["Submitted", "जमा किया गया"],
  fee_paid: ["Fee paid", "शुल्क मिला"],
  under_scrutiny: ["Under scrutiny", "जाँच में"],
  docs_verified: ["Documents verified", "दस्तावेज़ जाँचे गए"],
  under_review: ["Under review", "समीक्षा में"],
  shortlisted: ["Shortlisted", "चुनी हुई सूची में"],
  offer_issued: ["Offer issued", "प्रवेश प्रस्ताव भेजा गया"],
  accepted: ["Offer accepted", "प्रस्ताव स्वीकार"],
  fee_received: ["Fee received", "शुल्क जमा हुआ"],
  checks_complete: ["Checks complete", "सभी जाँच पूरी"],
  admission_confirmed: ["Admission confirmed", "प्रवेश पक्का"],
  erp_handover_acknowledged: ["Handed over to ERP", "ERP को सौंपा गया"],
  withdrawn: ["Withdrawn", "वापस लिया गया"],
  rejected: ["Not selected", "चयन नहीं हुआ"],
  waitlisted: ["Waitlisted", "प्रतीक्षा सूची में"],
};

export type ApplicationsKey = keyof typeof C;
const pick = (lang: Lang, pair: Pair): string => pair[lang === "hi" ? 1 : 0];
export const apps = (lang: Lang) => (key: ApplicationsKey): string => pick(lang, C[key]);
export const statusName = (lang: Lang, status: ApplicationStatus): string => pick(lang, STATUS[status]);
export const quotaName = (lang: Lang, quota: (typeof QUOTAS)[number]): string =>
  quota === "supernumerary" ? pick(lang, C.supernumerary) : OPTION_WORDS["quota"]![quota]![lang];
export const categoryName = (lang: Lang, category: string): string => OPTION_WORDS["category"]![category]?.[lang] ?? category;
