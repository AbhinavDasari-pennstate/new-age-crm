import { text, whyNotSent } from "./leads-copy";
import type { Lang } from "./messages";

// The words of the Campaigns pages (R3-M4), [English, Hindi]. Filters, stages and why a message did not go use the words of the
// Leads page (leads-copy.ts); a code in the address picks a sentence here, and nothing a link carries is ever shown.
const C = {
  title: ["Campaigns", "अभियान"],
  newCampaign: ["New campaign", "नया अभियान"],
  back: ["All campaigns", "सभी अभियान"],
  empty: ["No campaign yet.", "अभी कोई अभियान नहीं है।"],
  refused: ["Your role does not see campaigns.", "आपकी भूमिका को अभियान नहीं दिखते।"],
  mfa: ["Finish your authenticator step first.", "पहले अपना ऑथेंटिकेटर सेट करें।"],

  stDraft: ["Draft", "ड्राफ़्ट"],
  stScheduled: ["Scheduled for {when}", "{when} के लिए तय"],
  stLeaving: ["{n} waiting to leave", "{n} संदेश जाने बाकी"],
  stSent: ["Sent", "भेजा गया"],
  stStopped: ["Stopped", "रोका गया"],
  english: ["English", "अंग्रेज़ी"],
  hindi: ["Hindi", "हिंदी"],

  audience: ["Audience", "पाने वाले"],
  waiting: ["Waiting", "बाकी"],
  sent: ["Sent", "भेजे गए"],
  delivered: ["Delivered", "पहुँचे"],
  failed: ["Failed", "विफल"],
  replied: ["Replied within 72 hours", "72 घंटे के भीतर जवाब"],
  leadsCreated: ["Leads created", "बनी लीड"],
  applications: ["Applications attributed", "इससे आए आवेदन"],
  notMeasured: ["Not measured yet", "अभी मापा नहीं जाता"],
  ofSent: ["{p}% of sent", "भेजे गए का {p}%"],
  nothingSent: ["Nothing sent", "कुछ नहीं भेजा गया"],
  notRecorded: ["The enquiry form does not record the campaign a person came from, and clicks are not measured.", "पूछताछ फ़ॉर्म यह दर्ज नहीं करता कि व्यक्ति किस अभियान से आया, और क्लिक भी मापे नहीं जाते।"],

  name: ["Campaign name", "अभियान का नाम"],
  view: ["Saved view", "सहेजा हुआ व्यू"],
  message: ["Message", "संदेश"],
  chooseView: ["Choose a saved view", "सहेजा हुआ व्यू चुनें"],
  chooseMessage: ["Choose a message", "संदेश चुनें"],
  keepView: ["{view} (in this draft)", "{view} (इस ड्राफ़्ट में)"],
  viewTeam: ["{view} (team)", "{view} (टीम)"],
  saveDraft: ["Save draft", "ड्राफ़्ट सहेजें"],
  saveChanges: ["Save changes", "बदलाव सहेजें"],
  noViews: ["Save a view on the Leads page first.", "पहले लीड पेज पर एक व्यू सहेजें।"],
  toLeads: ["Open Leads", "लीड खोलें"],
  noTexts: ["No marketing message is approved and ready. Approve one under Templates.", "कोई मंज़ूर मार्केटिंग संदेश तैयार नहीं है। टेम्पलेट में एक मंज़ूर करें।"],
  toTemplates: ["Open Templates", "टेम्पलेट खोलें"],

  audienceHeading: ["Audience", "पाने वाले"],
  messageHeading: ["Message", "संदेश"],
  testHeading: ["Send a test", "जाँच भेजें"],
  sendHeading: ["Send", "भेजें"],
  changeHeading: ["Change this draft", "यह ड्राफ़्ट बदलें"],
  savedView: ["Saved view: {view}", "सहेजा हुआ व्यू: {view}"],
  noFilter: ["No filter: everyone you can see", "कोई फ़िल्टर नहीं: जो भी आप देख सकते हैं"],
  tableCaption: ["Audience, line by line", "पाने वाले, एक-एक पंक्ति"],
  why: ["Why", "कारण"],
  leftOut: ["Left out", "बाहर"],
  stay: ["Stay", "बचे"],
  inView: ["In the saved view", "सहेजे हुए व्यू में"],
  otherReasons: ["Other reasons", "अन्य कारण"],
  tooMany: ["This view holds too many people to count. Choose a narrower view.", "इस व्यू में गिनने के लिए बहुत ज़्यादा लोग हैं। छोटा व्यू चुनें।"],
  smsDnd: ["Numbers on the do-not-disturb register are checked as each message leaves, so fewer may go.", "हर संदेश जाते समय डू-नॉट-डिस्टर्ब रजिस्टर से नंबर जाँचे जाते हैं, इसलिए कम संदेश जा सकते हैं।"],
  ref: ["Enquiry reference", "पूछताछ संदर्भ"],
  refHint: ["The test goes to the person of this enquiry.", "जाँच संदेश इसी पूछताछ वाले व्यक्ति को जाएगा।"],
  sendTest: ["Send a test", "जाँच भेजें"],
  testCounts: ["Tests: {w} waiting, {s} sent", "जाँच: {w} बाकी, {s} भेजी गई"],
  startAt: ["Start time (optional, India time)", "शुरू होने का समय (वैकल्पिक, भारतीय समय)"],
  startHint: ["Leave it empty to start now.", "अभी शुरू करने के लिए खाली छोड़ें।"],
  read: ["I have read the message and the audience", "मैंने संदेश और पाने वाले पढ़ लिए हैं"],
  sendOne: ["Send to 1 person", "1 व्यक्ति को भेजें"],
  sendMany: ["Send to {n} people", "{n} लोगों को भेजें"],
  window: ["Messages leave between 9 am and 9 pm India time, after all other messages.", "संदेश भारतीय समय के सुबह 9 से रात 9 बजे के बीच, बाकी सभी संदेशों के बाद जाते हैं।"],
  nobody: ["Nobody in this view can be sent this message.", "इस व्यू में किसी को यह संदेश नहीं भेजा जा सकता।"],
  sendingOff: ["Sending is not switched on yet, so nothing can be sent.", "भेजना अभी चालू नहीं है, इसलिए कुछ नहीं भेजा जा सकता।"],
  managerSends: ["A marketing manager sends it.", "इसे मार्केटिंग प्रबंधक भेजते हैं।"],

  sentBy: ["Sent by {name} on {when}.", "{name} ने {when} को भेजा।"],
  scheduledBy: ["Scheduled by {name} on {when}, to start on {start}.", "{name} ने {when} को तय किया, शुरू: {start}।"],
  stoppedBy: ["Stopped by {name} on {when}. {n} had left.", "{name} ने {when} को रोका। {n} जा चुके थे।"],
  figuresHeading: ["Figures", "आँकड़े"],
  whyHeading: ["Why some did not go", "कुछ क्यों नहीं गए"],
  leftHeading: ["Left out of the audience", "पाने वालों से बाहर रखे गए"],
  stopLine: ["Messages that have not left will not be sent. What has gone cannot be called back. A stopped campaign cannot be started again.", "जो संदेश अभी नहीं गए, वे नहीं भेजे जाएँगे। जो जा चुके हैं, वे वापस नहीं आ सकते। रोका गया अभियान दोबारा शुरू नहीं हो सकता।"],
  stop: ["Stop this campaign", "यह अभियान रोकें"],

  // what a saved view filters on, where the Leads page has no word of its own
  fCity: ["City", "शहर"],
  fCampaign: ["Came from campaign", "किस अभियान से आए"],
  fMinor: ["Under 18", "18 से कम"],
  fActiveFrom: ["Last contact from", "आख़िरी संपर्क, से"],
  fActiveTo: ["Last contact until", "आख़िरी संपर्क, तक"],
  onePerson: ["one person", "एक व्यक्ति"],
  oneTeam: ["one team", "एक टीम"],
  oneProgramme: ["one programme", "एक कार्यक्रम"],

  // refusals
  errNoAccess: ["Your role does not do this.", "आपकी भूमिका यह काम नहीं करती।"],
  errCannotSend: ["Only a marketing manager sends, tests or stops a campaign.", "अभियान केवल मार्केटिंग प्रबंधक भेजते, जाँचते या रोकते हैं।"],
  errNotFound: ["That campaign was not found.", "वह अभियान नहीं मिला।"],
  errNotDraft: ["This campaign is not a draft any more.", "यह अभियान अब ड्राफ़्ट नहीं है।"],
  errChanged: ["Somebody changed the campaign or its message. Read it again, then try once more.", "किसी ने अभियान या उसका संदेश बदल दिया है। दोबारा पढ़ें, फिर कोशिश करें।"],
  errName: ["Give a name of 1 to 80 characters.", "1 से 80 अक्षरों का नाम दें।"],
  errViewGone: ["That saved view is not there any more. Choose another.", "वह सहेजा हुआ व्यू अब नहीं है। कोई दूसरा चुनें।"],
  errTplGone: ["The message is switched off or gone. Choose another.", "संदेश बंद या हटा दिया गया है। कोई दूसरा चुनें।"],
  errUnregistered: ["The message is not approved yet. Choose another.", "संदेश अभी मंज़ूर नहीं है। कोई दूसरा चुनें।"],
  errNotMarketing: ["Only a marketing message can carry a campaign. Choose another.", "अभियान में केवल मार्केटिंग संदेश जा सकता है। कोई दूसरा चुनें।"],
  errBlanks: ["This message has blanks to fill in. Choose one without blanks.", "इस संदेश में भरने के लिए खाली जगहें हैं। बिना खाली जगह वाला चुनें।"],
  errTime: ["Pick a start time between now and 90 days from now.", "अभी से 90 दिन के भीतर का समय चुनें।"],
  errSendingOff: ["Sending is not switched on yet, so nothing was sent.", "भेजना अभी चालू नहीं है, इसलिए कुछ नहीं भेजा गया।"],
  errTooMany: ["That is too many messages for now. Choose a narrower view, or wait for the waiting ones to leave.", "अभी इतने संदेश नहीं भेजे जा सकते। छोटा व्यू चुनें, या बाकी संदेश जाने तक रुकें।"],
  errNobody: ["Nobody in this view can be sent this message, so nothing was sent.", "इस व्यू में किसी को यह संदेश नहीं भेजा जा सकता, इसलिए कुछ नहीं भेजा गया।"],
  errNoProfile: ["No enquiry has that reference.", "इस संदर्भ की कोई पूछताछ नहीं है।"],
  errTestWaiting: ["A test to this enquiry is already waiting to leave.", "इस पूछताछ को एक जाँच संदेश पहले से जाने वाला है।"],
  errBadState: ["This campaign is not sending, so there is nothing to stop.", "यह अभियान भेजा नहीं जा रहा, इसलिए रोकने को कुछ नहीं है।"],
  errConfirm: ["Tick the box to say you have read the message and the audience.", "बताने के लिए बॉक्स पर निशान लगाएँ कि आपने संदेश और पाने वाले पढ़ लिए हैं।"],
  errBadInput: ["Something in the form was not right. Try again.", "फ़ॉर्म में कुछ ठीक नहीं था। दोबारा कोशिश करें।"],
  errFailed: ["That did not work. Try again.", "यह नहीं हो सका। दोबारा कोशिश करें।"],
  errTest: ["Not sent to that enquiry: {why}.", "उस पूछताछ को नहीं भेजा गया: {why}।"],

  doneSaved: ["Draft saved.", "ड्राफ़्ट सहेज लिया गया।"],
  doneTest: ["The test is waiting to leave.", "जाँच संदेश जाने के लिए कतार में है।"],
  doneSent: ["The campaign is waiting to leave.", "अभियान जाने के लिए कतार में है।"],
  doneScheduled: ["The campaign is scheduled.", "अभियान का समय तय हो गया है।"],
  doneStopped: ["The campaign is stopped.", "अभियान रोक दिया गया है।"],
} as const;

export type CampaignKey = keyof typeof C;
export const cmtext = (lang: Lang, key: CampaignKey): string => C[key][lang === "hi" ? 1 : 0];
export const cmfill = (s: string, values: Record<string, string | number>): string => s.replace(/\{(\w+)\}/g, (m, k: string) => String(values[k] ?? m));

const ERRORS: Record<string, CampaignKey> = {
  no_access: "errNoAccess", forbidden: "errNoAccess", mfa_required: "mfa", cannot_send: "errCannotSend", not_found: "errNotFound", not_draft: "errNotDraft", changed: "errChanged",
  bad_name: "errName", view_gone: "errViewGone", template_unavailable: "errTplGone", template_unregistered: "errUnregistered", not_marketing: "errNotMarketing", has_blanks: "errBlanks",
  bad_time: "errTime", sending_off: "errSendingOff", too_many: "errTooMany", nobody: "errNobody", no_profile: "errNoProfile", test_waiting: "errTestWaiting", bad_state: "errBadState", confirm: "errConfirm", bad_input: "errBadInput",
};

/** The sentence for a ?error= code. A code the shared check refused a test with says why in the words of the Leads page. */
export function campaignError(code: string | undefined, lang: Lang): string | null {
  if (!code) return null;
  if (Object.hasOwn(ERRORS, code)) return cmtext(lang, ERRORS[code]!);
  const why = whyNotSent(code);
  return why === "whyOther" ? cmtext(lang, "errFailed") : cmfill(cmtext(lang, "errTest"), { why: text(lang, why) });
}

const DONE: Record<string, CampaignKey> = { saved: "doneSaved", test_queued: "doneTest", sent: "doneSent", scheduled: "doneScheduled", stopped: "doneStopped" };
export const campaignDone = (code: string | undefined, lang: Lang): string | null => (code && Object.hasOwn(DONE, code) ? cmtext(lang, DONE[code]!) : null);
