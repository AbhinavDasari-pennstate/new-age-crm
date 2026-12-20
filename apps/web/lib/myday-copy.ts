import type { ImportReason } from "@newage/core/imports";
import { doneNotice as leadsDone, errorNotice as leadsError } from "./leads-copy";
import type { Lang } from "./messages";

// Every sentence on My Day, Imports and the Next best action rules, in English and Hindi. A code in the address picks a sentence;
// nothing a crafted link carries is ever shown. The Hindi wants a native reader before a college sees it (plan/followups.md).
type Pair = readonly [string, string];

const C = {
  // navigation and titles
  navMyDay: ["My Day", "आज का दिन"],
  navMyDayShort: ["My Day", "आज"],
  navImports: ["Imports", "आयात"],
  navNba: ["Next best action", "अगली सर्वश्रेष्ठ कार्रवाई"],
  mdTitle: ["My Day", "आज का दिन"],

  // My Day
  mdStart: ["Start with {name}.", "{name} से शुरू करें।"],
  mdEmpty: ["Nothing is waiting for you right now.", "अभी आपके लिए कुछ बाकी नहीं है।"],
  mdOpenLeads: ["Open the Leads list", "लीड की सूची खोलें"],
  mdOverdue: ["Overdue", "देरी से"],
  mdToday: ["Due today", "आज बाकी"],
  mdQuiet: ["No contact in {d} days", "{d} दिनों से संपर्क नहीं"],
  mdBrief: ["In brief", "संक्षेप में"],
  mdFigOverdue: ["Overdue follow-ups", "देरी वाले फ़ॉलो-अप"],
  mdFigToday: ["Due today", "आज बाकी"],
  mdFigWaiting: ["New leads waiting", "इंतज़ार में नई लीड"],
  mdFigFirst: ["First response today", "आज का पहला जवाब"],
  mdFigFirstSub: ["median", "मध्यमान"],
  mdFigNone: ["None yet", "अभी नहीं"],
  mdMinutes: ["{n} min", "{n} मिनट"],
  mdNeedMfa: ["Finish the authenticator step to see your day.", "अपना दिन देखने के लिए ऑथेंटिकेटर का चरण पूरा करें।"],
  mdNoMfaLink: ["Go to the authenticator step", "ऑथेंटिकेटर के चरण पर जाएँ"],
  mdMore: ["{n} more are waiting. Work from the top and they will move up.", "{n} और बाकी हैं। ऊपर से शुरू करें, वे ऊपर आती जाएँगी।"],
  sugOverdue: ["The follow-up is overdue. Call, or log what happened.", "फ़ॉलो-अप में देरी है। कॉल करें, या जो हुआ वह दर्ज करें।"],
  sugToday: ["Follow-up due today at {time}.", "आज {time} पर फ़ॉलो-अप है।"],
  sugCallNew: ["Verified {h} hours ago and not contacted yet. Call now.", "{h} घंटे पहले सत्यापित हुई, अभी संपर्क नहीं हुआ। अभी कॉल करें।"],
  sugCallNewDays: ["Verified {d} days ago and not contacted yet. Call now.", "{d} दिन पहले सत्यापित हुई, अभी संपर्क नहीं हुआ। अभी कॉल करें।"],
  sugQuiet: ["No contact for {d} days. Follow up.", "{d} दिनों से संपर्क नहीं हुआ। फ़ॉलो-अप करें।"],
  sugNothing: ["Open the lead and decide what is next.", "लीड खोलकर तय करें कि आगे क्या करना है।"],
  marginLastContact: ["last contact", "आख़िरी संपर्क"],
  marginEnquiry: ["enquiry", "पूछताछ"],
  actCallNow: ["Call now", "अभी कॉल करें"],
  actLogOutcome: ["Log outcome", "नतीजा दर्ज करें"],
  actSnooze: ["Snooze a day", "एक दिन टालें"],
  actNotNow: ["Not now", "अभी नहीं"],
  dismissWhy: ["Why set this aside?", "इसे अलग क्यों रखना है?"],
  dr_already_done: ["Already done", "पहले ही हो चुका"],
  dr_wrong_time: ["Wrong time", "सही समय नहीं"],
  dr_not_relevant: ["Not relevant", "काम का नहीं"],
  dr_asked_not_to_contact: ["Asked not to be contacted", "संपर्क न करने को कहा"],
  dr_other: ["Other", "अन्य"],
  doneSuggestionSet: ["The suggestion was set aside.", "सुझाव अलग रख दिया गया।"],
  doneSnoozed: ["Snoozed until tomorrow.", "कल तक टाल दिया गया।"],
  teamTitle: ["Your team", "आपकी टीम"],
  teamOverdue: ["{n} overdue", "{n} देरी से"],
  teamFirst: ["first response {n} min", "पहला जवाब {n} मिनट"],
  teamNone: ["No counsellors on your team yet. An administrator adds them in Users and Roles.", "आपकी टीम में अभी कोई काउंसलर नहीं है। प्रशासक उन्हें उपयोगकर्ता और भूमिकाएँ में जोड़ता है।"],
  remOn: ["Turn on reminders on this device", "इस डिवाइस पर रिमाइंडर चालू करें"],
  remNote: ["A short note when follow-ups are due. It never shows a student's name or phone number.", "फ़ॉलो-अप बाकी होने पर एक छोटा संदेश। उसमें कभी छात्र का नाम या फ़ोन नंबर नहीं होता।"],
  remDone: ["Reminders are on for this device.", "इस डिवाइस पर रिमाइंडर चालू हैं।"],
  remOff: ["Turn off", "बंद करें"],
  remBlocked: ["Notifications are blocked in this browser. Allow them in the browser settings.", "इस ब्राउज़र में नोटिफ़िकेशन बंद हैं। ब्राउज़र की सेटिंग में अनुमति दें।"],
  remUnsupported: ["This browser cannot show reminders. On an iPhone, add New Age to the Home Screen first.", "यह ब्राउज़र रिमाइंडर नहीं दिखा सकता। iPhone पर पहले New Age को होम स्क्रीन पर जोड़ें।"],
  remFailed: ["Reminders could not be turned on. Try again in a moment.", "रिमाइंडर चालू नहीं हो सके। थोड़ी देर बाद फिर कोशिश करें।"],

  // Imports
  impTitle: ["Imports", "आयात"],
  impSub: ["Bring in the leads from a fair or a spreadsheet.", "मेले या स्प्रेडशीट की लीड यहाँ लाएँ।"],
  impNew: ["New import", "नया आयात"],
  impChooseFile: ["Choose file", "शीट चुनें"],
  impNoFileChosen: ["No file chosen", "कोई फ़ाइल नहीं चुनी गई"],
  impFile: ["Spreadsheet (CSV or Excel)", "स्प्रेडशीट (CSV या Excel)"],
  impSource: ["Where these leads came from", "ये लीड कहाँ से आईं"],
  impSourceHint: ["For example: Kochi education fair", "जैसे: कोच्चि शिक्षा मेला"],
  impBasis: ["Consent for these people", "इन लोगों की सहमति"],
  basis_none: ["No consent record", "सहमति का रिकॉर्ड नहीं"],
  basis_column: ["A consent column in the sheet", "शीट में सहमति का कॉलम"],
  basis_signed: ["Signed consent forms", "हस्ताक्षरित सहमति फ़ॉर्म"],
  impDobNote: ["Every row needs an adult date of birth. A row without one is dropped and never saved.", "हर पंक्ति में बालिग की जन्म तिथि चाहिए। जिसमें नहीं है, उसे छोड़ दिया जाता है और कभी सहेजा नहीं जाता।"],
  impDeleteNote: ["The file is deleted as soon as the check is done.", "जाँच पूरी होते ही फ़ाइल हटा दी जाती है।"],
  impUpload: ["Upload and read the sheet", "अपलोड करें और शीट पढ़ें"],
  impPast: ["Earlier imports", "पिछले आयात"],
  impNoRuns: ["No imports yet.", "अभी कोई आयात नहीं।"],
  impBack: ["All imports", "सभी आयात"],
  impRows: ["{n} rows", "{n} पंक्तियाँ"],
  impNoAccess: ["Ask your director or administrator to import the sheet.", "अपने निदेशक या प्रशासक से शीट आयात करने को कहें।"],
  impNeedMfa: ["Finish the authenticator step to import leads.", "लीड आयात करने के लिए ऑथेंटिकेटर का चरण पूरा करें।"],
  impOff: ["Imports are not switched on for this college yet. Add leads one at a time with Add lead.", "इस कॉलेज के लिए आयात अभी चालू नहीं है। लीड एक-एक करके 'लीड जोड़ें' से जोड़ें।"],
  impOffLink: ["Add lead", "लीड जोड़ें"],
  stUploaded: ["Waiting for the column choices", "कॉलम चुनने का इंतज़ार"],
  stChecked: ["Checked, waiting for your go", "जाँच हो गई, आपकी हाँ का इंतज़ार"],
  stImporting: ["Importing", "आयात हो रहा है"],
  stDone: ["Done", "पूरा"],
  stFailed: ["Stopped", "रुक गया"],
  stCancelled: ["Cancelled", "रद्द"],
  impMapTitle: ["Which column is which?", "कौन सा कॉलम कौन सा है?"],
  impMapNote: ["The date of birth column is required. Names and phone numbers are read only to check them and are never shown here.", "जन्म तिथि का कॉलम ज़रूरी है। नाम और फ़ोन नंबर केवल जाँचने के लिए पढ़े जाते हैं और यहाँ कभी नहीं दिखते।"],
  impNoColumn: ["Not in the sheet", "शीट में नहीं है"],
  fld_first_name: ["First name", "पहला नाम"],
  fld_last_name: ["Last name", "उपनाम"],
  fld_full_name: ["Full name", "पूरा नाम"],
  fld_phone: ["Phone", "फ़ोन"],
  fld_email: ["Email", "ईमेल"],
  fld_dob: ["Date of birth (required)", "जन्म तिथि (ज़रूरी)"],
  fld_state: ["State", "राज्य"],
  fld_city: ["City", "शहर"],
  fld_programme: ["Programme", "कार्यक्रम"],
  fld_consent: ["Consent (yes or no)", "सहमति (हाँ या नहीं)"],
  impCheck: ["Check the sheet", "शीट जाँचें"],
  impCheckNote: ["Nothing is saved yet. You will see what would happen first.", "अभी कुछ सहेजा नहीं जाएगा। पहले आप देखेंगे कि क्या होगा।"],
  kpiRows: ["Rows read", "पढ़ी गई पंक्तियाँ"],
  kpiCreate: ["Leads to create", "बनने वाली लीड"],
  kpiCreated: ["Leads created", "बनी लीड"],
  kpiDup: ["Duplicates skipped", "छोड़े गए डुप्लिकेट"],
  kpiErrors: ["Rows with errors", "त्रुटि वाली पंक्तियाँ"],
  kpiDropped: ["Dropped: no adult date of birth", "छोड़ी गईं: बालिग जन्म तिथि नहीं"],
  kpiNoConsent: ["No consent evidence, marketing blocked", "सहमति का सबूत नहीं, मार्केटिंग बंद"],
  impGo: ["Import {n} leads", "{n} लीड आयात करें"],
  impNothing: ["Nothing can be imported from this sheet. Download the rows left out to see why.", "इस शीट से कुछ भी आयात नहीं हो सकता। कारण देखने के लिए छोड़ी गई पंक्तियाँ डाउनलोड करें।"],
  impCancel: ["Cancel this import", "यह आयात रद्द करें"],
  impErrors: ["Download the rows left out", "छोड़ी गई पंक्तियाँ डाउनलोड करें"],
  impErrorsNote: ["The file lists row numbers and reasons only, never names or numbers.", "फ़ाइल में केवल पंक्ति संख्या और कारण हैं, कभी नाम या नंबर नहीं।"],
  impErrHead: ["Row", "पंक्ति"],
  impErrReason: ["Reason", "कारण"],
  impBy: ["by {name}", "{name} द्वारा"],
  impBlockedNote: ["Imported leads stay blocked from marketing until consent is recorded.", "आयात की गई लीड पर सहमति दर्ज होने तक मार्केटिंग बंद रहती है।"],
  doneImportUploaded: ["The sheet was read. Choose the columns.", "शीट पढ़ ली गई। कॉलम चुनें।"],
  doneImportChecked: ["The check is done. Nothing is saved yet.", "जाँच हो गई। अभी कुछ सहेजा नहीं गया।"],
  doneImportDone: ["The import is finished and the file is deleted.", "आयात पूरा हुआ और फ़ाइल हटा दी गई।"],
  doneImportCancelled: ["The import was cancelled and the file deleted.", "आयात रद्द हुआ और फ़ाइल हटा दी गई।"],
  errImpEmpty: ["The file is empty.", "फ़ाइल खाली है।"],
  errImpUnreadable: ["That file could not be read. Use a CSV file or an Excel .xlsx file.", "वह फ़ाइल पढ़ी नहीं जा सकी। CSV या Excel .xlsx फ़ाइल इस्तेमाल करें।"],
  errImpTooBig: ["The file is too big. The limit is 5 MB, 2,000 rows and 60 columns.", "फ़ाइल बहुत बड़ी है। सीमा 5 MB, 2,000 पंक्तियाँ और 60 कॉलम है।"],
  errImpFileGone: ["The file is no longer stored. Upload it again.", "फ़ाइल अब रखी नहीं है। उसे फिर अपलोड करें।"],
  errImpDob: ["Choose the column with the date of birth. If the sheet has none, cancel this import, add the column and upload it again.", "जन्म तिथि वाला कॉलम चुनें। शीट में नहीं है तो यह आयात रद्द करें, कॉलम जोड़ें और फिर अपलोड करें।"],
  errImpDate1904: ["This workbook counts dates from 1904, so its dates would be read wrongly. Save it as a CSV file and upload that.", "यह वर्कबुक तारीख़ें 1904 से गिनती है, इसलिए उसकी तारीख़ें ग़लत पढ़ी जाएँगी। इसे CSV फ़ाइल के रूप में सहेजें और वही अपलोड करें।"],
  errImpName: ["Choose a name column: first name or full name.", "नाम का कॉलम चुनें: पहला नाम या पूरा नाम।"],
  errImpContact: ["Choose a phone or an email column.", "फ़ोन या ईमेल का कॉलम चुनें।"],
  errImpNotReady: ["This import is not at that step.", "यह आयात उस चरण पर नहीं है।"],
  errImpStore: ["Imports are not switched on for this college yet. Add leads one at a time with Add lead.", "इस कॉलेज के लिए आयात अभी चालू नहीं है। लीड एक-एक करके 'लीड जोड़ें' से जोड़ें।"],
  errImpNoFile: ["Choose a file first.", "पहले फ़ाइल चुनें।"],
  errImpSource: ["Say where these leads came from.", "बताएँ कि ये लीड कहाँ से आईं।"],

  // Next best action rules (Setup)
  nbaTitle: ["Next best action", "अगली सर्वश्रेष्ठ कार्रवाई"],
  nbaIntro: ["The rules My Day uses to suggest what to do with a lead. The first rule that fits is the one shown. Each change is a new version, and old versions are kept.", "आज का दिन इन नियमों से सुझाता है कि लीड के साथ क्या करना है। जो पहला नियम बैठता है वही दिखता है। हर बदलाव एक नया संस्करण है और पुराने संस्करण रखे जाते हैं।"],
  nbaVersion: ["Version {n}", "संस्करण {n}"],
  nbaBuiltIn: ["built-in rules", "बने-बनाए नियम"],
  nbaDefault: ["Built-in rules (nothing published yet)", "बने-बनाए नियम (अभी कुछ प्रकाशित नहीं)"],
  nbaInForce: ["In force", "लागू"],
  nbaOrder: ["Order", "क्रम"],
  nbaEnabled: ["On", "चालू"],
  nbaSettings: ["Settings", "सेटिंग"],
  nbaNote: ["Note for this version (optional)", "इस संस्करण के लिए टिप्पणी (वैकल्पिक)"],
  nbaPublish: ["Publish as a new version", "नए संस्करण के रूप में प्रकाशित करें"],
  nbaOff: ["off", "बंद"],
  nbaHistory: ["All versions, newest first", "सभी संस्करण, नया पहले"],
  nbaCounts: ["Suggestions set aside in the last 30 days", "पिछले 30 दिनों में अलग रखे गए सुझाव"],
  nbaCountsNone: ["None yet.", "अभी कोई नहीं।"],
  nbaCountLine: ["{reason}: {n}", "{reason}: {n}"],
  nbaPosition: ["Place {n}", "स्थान {n}"],
  rule_follow_up_overdue: ["Follow-up overdue", "फ़ॉलो-अप में देरी"],
  rule_follow_up_today: ["Follow-up due today", "आज का फ़ॉलो-अप"],
  rule_call_new: ["Verified, not contacted", "सत्यापित, संपर्क नहीं हुआ"],
  rule_quiet: ["No contact for a while", "कुछ समय से संपर्क नहीं"],
  ruleHelp_follow_up_overdue: ["The lead has a follow-up whose time has passed.", "लीड के किसी फ़ॉलो-अप का समय बीत चुका है।"],
  ruleHelp_follow_up_today: ["The lead has a follow-up later today.", "लीड का फ़ॉलो-अप आज बाद में है।"],
  ruleHelp_call_new: ["The enquiry was verified and nobody has contacted it yet.", "पूछताछ सत्यापित हुई और अभी किसी ने संपर्क नहीं किया।"],
  ruleHelp_quiet: ["Nobody has called or messaged for several days.", "कई दिनों से किसी ने कॉल या संदेश नहीं किया।"],
  param_call_after_hours: ["Call a new lead after (hours, 1 to 72)", "नई लीड को कॉल करें इतने घंटे बाद (1 से 72)"],
  param_quiet_days: ["Quiet after (days, 1 to 30)", "इतने दिन बाद चुप (1 से 30)"],
  param_dismiss_days: ["A set-aside suggestion stays quiet (days, 1 to 30)", "अलग रखा सुझाव इतने दिन चुप रहता है (1 से 30)"],
  doneNbaPublished: ["The new version is in force.", "नया संस्करण लागू हो गया।"],
  errNbaInvalid: ["Those rules are not valid. Each rule appears once and each setting is a whole number in its range.", "ये नियम सही नहीं हैं। हर नियम एक बार आता है और हर सेटिंग अपनी सीमा में पूरी संख्या है।"],
} as const satisfies Record<string, Pair>;

export type MyDayKey = keyof typeof C;

const at = (lang: Lang): 0 | 1 => (lang === "hi" ? 1 : 0);
export const mtext = (lang: Lang, key: MyDayKey): string => C[key][at(lang)];

/** A function bound to a language, as copy() of the lead screens is. */
export const mcopy = (lang: Lang) => (key: MyDayKey): string => mtext(lang, key);

/** One sentence with its {n}, {name}, {d}, {h} and {time} filled in. */
export const mfill = (s: string, v: Record<string, string | number>): string => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ""));

const DONE: Record<string, MyDayKey> = {
  suggestion_set: "doneSuggestionSet", snoozed: "doneSnoozed", import_uploaded: "doneImportUploaded", import_checked: "doneImportChecked",
  import_done: "doneImportDone", import_cancelled: "doneImportCancelled", nba_published: "doneNbaPublished",
};
const ERRORS: Record<string, MyDayKey> = {
  empty: "errImpEmpty", unreadable: "errImpUnreadable", too_large: "errImpTooBig", too_many_rows: "errImpTooBig", too_many_columns: "errImpTooBig", date_1904: "errImpDate1904", file_gone: "errImpFileGone",
  dob_required: "errImpDob", name_required: "errImpName", contact_required: "errImpContact", not_ready: "errImpNotReady", store: "errImpStore", no_file: "errImpNoFile",
  no_source: "errImpSource", invalid: "errNbaInvalid",
};

/** The sentence for a ?done= code of these pages, else the lead screens' sentence for it, else null. */
export const doneText = (code: string | undefined, lang: Lang): string | null => (code && DONE[code] ? mtext(lang, DONE[code]) : leadsDone(code, lang));
/** The sentence for an ?error= code of these pages, else the lead screens' sentence (an unknown code reads as a plain failure). */
export const errorText = (code: string | undefined, lang: Lang): string | null => (code && ERRORS[code] ? mtext(lang, ERRORS[code]) : leadsError(code, lang));

/** The labels of the rows left out of an import, in the person's language (the downloaded file uses them). */
const REASONS: Record<ImportReason, Pair> = {
  no_adult_dob: ["No adult date of birth", "बालिग जन्म तिथि नहीं"],
  name_missing: ["Name missing", "नाम नहीं है"],
  contact_missing: ["No phone or email", "फ़ोन या ईमेल नहीं"],
  phone_invalid: ["Phone number not valid", "फ़ोन नंबर सही नहीं"],
  email_invalid: ["Email not valid", "ईमेल सही नहीं"],
  duplicate_in_file: ["Same person twice in the file", "फ़ाइल में एक ही व्यक्ति दो बार"],
  already_a_lead: ["Already a lead", "पहले से लीड है"],
  create_failed: ["Could not be saved", "सहेजी नहीं जा सकी"],
  has_aadhaar: ["Aadhaar number in the row", "पंक्ति में आधार संख्या"],
};
export const reasonLabels = (lang: Lang): Record<ImportReason, string> =>
  Object.fromEntries(Object.entries(REASONS).map(([k, v]) => [k, v[at(lang)]])) as Record<ImportReason, string>;
