import type { Lang } from "./messages";

// Every sentence on the Inbox screens, in English and Hindi. A code in the address picks a sentence; nothing a crafted link carries is ever
// shown. The Hindi was written by the builder and is for a native reader to check (plan/followups.md, "From R1-M11 build").
type Pair = readonly [string, string];

const C = {
  // places
  navInbox: ["Inbox", "इनबॉक्स"],
  inboxTitle: ["Inbox", "इनबॉक्स"],
  back: ["Back to Inbox", "इनबॉक्स पर वापस"],

  // the numbers on top
  kpiUnread: ["Unread", "बिना पढ़े"],
  kpiClosing: ["Window closing within 2 hours", "2 घंटे में बंद होने वाली विंडो"],
  kpiFirst: ["Median first reply today", "आज पहले जवाब का औसत समय"],
  kpiFirstNone: ["No replies yet today", "आज अभी कोई जवाब नहीं"],
  minutes: ["{n} min", "{n} मिनट"],
  figures: ["Today in the Inbox", "आज इनबॉक्स में"],

  // the filters
  filters: ["Filters", "फ़िल्टर"],
  fAll: ["All", "सभी"],
  fUnread: ["Unread", "बिना पढ़े"],
  fClosing: ["Closing soon", "जल्द बंद होने वाली"],
  fMine: ["Mine", "मेरी"],
  fUnknown: ["Unknown numbers", "अनजान नंबर"],
  none: ["No messages here.", "यहाँ कोई संदेश नहीं।"],

  // a row of the list
  unknownNumber: ["Unknown number", "अनजान नंबर"],
  pickNeeded: ["{n} profiles share this number: pick one", "इस नंबर पर {n} प्रोफ़ाइल हैं: एक चुनें"],
  aboutName: ["About {name}", "{name} के बारे में"],
  unreadN: ["{n} unread", "{n} बिना पढ़े"],
  assignedTo: ["With {name}", "{name} के पास"],
  notAssigned: ["Not assigned", "किसी को नहीं सौंपा"],
  yourTurn: ["Waiting for a reply", "जवाब का इंतज़ार"],
  answered: ["Answered", "जवाब दिया गया"],
  noLines: ["No messages kept", "कोई संदेश नहीं रखा गया"],
  chWhatsapp: ["WhatsApp", "व्हाट्सऐप"],
  chSms: ["SMS", "एसएमएस"],
  chEmail: ["Email", "ईमेल"],

  // the window
  windowOpen: ["Free text for {h}h {m}m more", "फ़्री टेक्स्ट {h} घं {m} मि और"],
  windowOpenShort: ["Free text for {m}m more", "फ़्री टेक्स्ट {m} मि और"],
  windowShut: ["Window closed: templates only", "विंडो बंद: सिर्फ़ टेम्पलेट"],
  windowSms: ["SMS: templates only", "एसएमएस: सिर्फ़ टेम्पलेट"],

  // the thread
  threadTitle: ["Conversation", "बातचीत"],
  channelLine: ["{phone}, {channel}", "{phone}, {channel}"],
  pickTitle: ["Which profile is this about?", "यह किस प्रोफ़ाइल के बारे में है?"],
  pickIntro: ["{n} profiles share this number, so nothing is filed on one until you pick. Pick who the messages are about.", "इस नंबर पर {n} प्रोफ़ाइल हैं, इसलिए आपके चुनने तक कुछ भी किसी पर दर्ज नहीं होता। चुनें कि संदेश किसके बारे में हैं।"],
  pickChoose: ["Profile", "प्रोफ़ाइल"],
  pickNew: ["Use for new messages", "नए संदेशों के लिए यही"],
  pickAll: ["Use for earlier messages too", "पुराने संदेश भी इसी पर"],
  changeTitle: ["Change the profile", "प्रोफ़ाइल बदलें"],
  changeIntro: ["New messages will follow your choice. Earlier messages stay where they are unless you move them too.", "नए संदेश आपकी पसंद पर जाएँगे। पुराने संदेश वहीं रहते हैं, जब तक आप उन्हें भी न हटाएँ।"],
  aboutLine: ["About {name}, {ref}", "{name} के बारे में, {ref}"],
  noProfileYet: ["No profile picked yet", "अभी कोई प्रोफ़ाइल नहीं चुनी"],
  hiddenProfile: ["A profile you cannot open", "एक प्रोफ़ाइल जो आप नहीं खोल सकते"],
  moreNotYours: ["{n} more on this number are not yours to see.", "इस नंबर की {n} और प्रोफ़ाइल आपके देखने के लिए नहीं हैं।"],
  stranger: ["Nobody on file has this number. The message is kept for 7 days and cannot be answered here.", "इस नंबर की कोई प्रोफ़ाइल नहीं है। संदेश 7 दिन रखा जाता है और यहाँ से इसका जवाब नहीं दिया जा सकता।"],
  openProfile: ["Open the profile", "प्रोफ़ाइल खोलें"],
  messages: ["Messages", "संदेश"],
  received: ["Received", "प्राप्त"],
  sentBy: ["Sent by {name}", "{name} ने भेजा"],
  sentSystem: ["Sent automatically", "अपने आप भेजा गया"],
  template: ["Template: {name}", "टेम्पलेट: {name}"],
  noBody: ["The text cannot be shown on this server.", "इस सर्वर पर संदेश का पाठ नहीं दिखाया जा सकता।"],
  stSent: ["Sent", "भेजा गया"],
  stDelivered: ["Delivered", "पहुँच गया"],
  stRead: ["Read", "पढ़ा गया"],
  stFailed: ["Not delivered. Call instead.", "नहीं पहुँचा। फ़ोन करें।"],
  stQueued: ["Waiting to send", "भेजने की कतार में"],
  stSending: ["Sending", "भेजा जा रहा है"],
  stCancelled: ["Stopped", "रोका गया"],
  nothingYet: ["Nothing to show.", "दिखाने को कुछ नहीं।"],
  waiting: ["Waiting to go", "जाने के इंतज़ार में"],

  // the reply
  replyTitle: ["Reply", "जवाब"],
  replyLabel: ["Your message", "आपका संदेश"],
  replyHint: ["Free text, to this WhatsApp number, until {time}.", "फ़्री टेक्स्ट, इस व्हाट्सऐप नंबर पर, {time} तक।"],
  replySend: ["Send reply", "जवाब भेजें"],
  replyClosed: ["The 24 hour window has closed, so free text cannot go. Send a template.", "24 घंटे की विंडो बंद हो गई है, इसलिए फ़्री टेक्स्ट नहीं जा सकता। टेम्पलेट भेजें।"],
  replySms: ["An SMS goes out only as an approved template.", "एसएमएस सिर्फ़ मंज़ूर टेम्पलेट के रूप में जाता है।"],
  replyNeedPick: ["Pick a profile first: a reply is filed on it.", "पहले प्रोफ़ाइल चुनें: जवाब उसी पर दर्ज होता है।"],
  replyNotYours: ["The profile on this thread is not one you can send for. Pick one of yours.", "इस बातचीत की प्रोफ़ाइल पर आप संदेश नहीं भेज सकते। अपनी कोई प्रोफ़ाइल चुनें।"],
  sendingOff: ["Sending is switched off on this server, so nothing can be sent yet.", "इस सर्वर पर भेजना बंद है, इसलिए अभी कुछ नहीं भेजा जा सकता।"],
  tplTitle: ["Send a template", "टेम्पलेट भेजें"],
  tplChoose: ["Template", "टेम्पलेट"],
  tplValue: ["Value {n}", "मान {n}"],
  tplSend: ["Send template", "टेम्पलेट भेजें"],
  tplNone: ["No approved template can go on this thread.", "इस बातचीत पर कोई मंज़ूर टेम्पलेट नहीं जा सकता।"],

  // assign
  assignTitle: ["Assigned to", "किसे सौंपा"],
  assignChoose: ["Person", "व्यक्ति"],
  assignNobody: ["Nobody", "कोई नहीं"],
  assignSave: ["Save", "सहेजें"],
  assignHint: ["Only people who can open this thread are listed.", "सिर्फ़ वही लोग दिखते हैं जो यह बातचीत खोल सकते हैं।"],

  // follow-up
  followTitle: ["Follow up later", "बाद में फ़ॉलो-अप"],
  followWhen: ["When", "कब"],
  followNote: ["Note", "नोट"],
  followSave: ["Schedule follow-up", "फ़ॉलो-अप तय करें"],
  followNeedPick: ["Pick a profile first: a follow-up belongs to one.", "पहले प्रोफ़ाइल चुनें: फ़ॉलो-अप एक प्रोफ़ाइल का होता है।"],

  // notices
  doneRead: ["Marked read.", "पढ़ा हुआ चिह्नित किया।"],
  donePicked: ["Profile picked.", "प्रोफ़ाइल चुनी गई।"],
  donePickedAll: ["Profile picked, earlier messages moved.", "प्रोफ़ाइल चुनी गई, पुराने संदेश भी हटाए गए।"],
  doneAssigned: ["Assigned.", "सौंप दिया।"],
  doneUnassigned: ["No longer assigned.", "अब किसी को नहीं सौंपा।"],
  doneReply: ["Reply queued. It goes out in a minute.", "जवाब कतार में है। एक मिनट में चला जाएगा।"],
  doneTemplate: ["Template queued. It goes out in a minute.", "टेम्पलेट कतार में है। एक मिनट में चला जाएगा।"],
  doneFollow: ["Follow-up scheduled.", "फ़ॉलो-अप तय हुआ।"],
  errFailed: ["That did not work. Nothing was changed.", "यह नहीं हो सका। कुछ नहीं बदला।"],
  errNoAccess: ["You cannot do that on this thread.", "इस बातचीत पर आप यह नहीं कर सकते।"],
  errMfa: ["Finish the authenticator step first.", "पहले ऑथेंटिकेटर वाला चरण पूरा करें।"],
  errPick: ["Pick a profile first.", "पहले प्रोफ़ाइल चुनें।"],
  errBadProfile: ["That profile does not hold this number.", "इस नंबर पर वह प्रोफ़ाइल नहीं है।"],
  errWindow: ["The 24 hour window has closed. Send a template instead.", "24 घंटे की विंडो बंद है। इसके बदले टेम्पलेट भेजें।"],
  errText: ["Free text goes only on WhatsApp. Send a template.", "फ़्री टेक्स्ट सिर्फ़ व्हाट्सऐप पर जाता है। टेम्पलेट भेजें।"],
  errEmpty: ["Write a message first.", "पहले संदेश लिखें।"],
  errVars: ["The values do not fit this template.", "ये मान इस टेम्पलेट में नहीं बैठते।"],
  errMarketing: ["A marketing template is never a reply.", "मार्केटिंग टेम्पलेट कभी जवाब नहीं होता।"],
  errUnregistered: ["That template is not approved by the provider yet.", "वह टेम्पलेट अभी प्रदाता से मंज़ूर नहीं है।"],
  errChannel: ["That template is for another channel.", "वह टेम्पलेट दूसरे माध्यम का है।"],
  errAssignee: ["That person cannot open this thread.", "वह व्यक्ति यह बातचीत नहीं खोल सकता।"],
  errNoProfile: ["Nobody on file has this number, so it cannot be answered here.", "इस नंबर की कोई प्रोफ़ाइल नहीं है, इसलिए यहाँ जवाब नहीं दिया जा सकता।"],
  errNotYours: ["The profile on this thread is not yours to send for.", "इस बातचीत की प्रोफ़ाइल पर आप संदेश नहीं भेज सकते।"],
  errSendingOff: ["Sending is switched off on this server.", "इस सर्वर पर भेजना बंद है।"],
  errCrypto: ["The text could not be protected on this server, so nothing was sent.", "इस सर्वर पर पाठ सुरक्षित नहीं हो सका, इसलिए कुछ नहीं भेजा गया।"],
  errTemplateGone: ["That template is no longer there.", "वह टेम्पलेट अब नहीं है।"],
  errBadInput: ["Something in the form was missing.", "फ़ॉर्म में कुछ छूट गया था।"],
  errBadDue: ["Pick a time in the future.", "आगे का समय चुनें।"],
} as const satisfies Record<string, Pair>;

export type InboxKey = keyof typeof C;

export const itext = (lang: Lang, key: InboxKey): string => C[key][lang === "hi" ? 1 : 0];
export const inboxCopy = (lang: Lang) => (key: InboxKey): string => itext(lang, key);
export const ifill = (s: string, v: Record<string, string | number>): string => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ""));

const DONE: Record<string, InboxKey> = {
  read: "doneRead", picked: "donePicked", picked_all: "donePickedAll", assigned: "doneAssigned", unassigned: "doneUnassigned", reply: "doneReply", template: "doneTemplate", follow: "doneFollow",
};
const ERRORS: Record<string, InboxKey> = {
  failed: "errFailed", forbidden: "errNoAccess", no_access: "errNoAccess", mfa_required: "errMfa", pick_profile: "errPick", bad_profile: "errBadProfile", window_closed: "errWindow",
  text_not_allowed: "errText", empty: "errEmpty", bad_variables: "errVars", marketing_to_conversation: "errMarketing", template_unregistered: "errUnregistered", channel_mismatch: "errChannel",
  bad_assignee: "errAssignee", no_profile: "errNoProfile", profile_not_yours: "errNotYours", sending_off: "errSendingOff", crypto: "errCrypto", template_unavailable: "errTemplateGone",
  bad_input: "errBadInput", bad_due: "errBadDue",
};
/** The sentence for a ?done= code, or null for one we do not know. */
export const inboxDone = (code: string | undefined, lang: Lang): string | null => (code && DONE[code] ? itext(lang, DONE[code]) : null);
/** The sentence for an ?error= code. A code we do not know reads as a plain failure. */
export const inboxError = (code: string | undefined, lang: Lang): string | null => (code ? itext(lang, ERRORS[code] ?? "errFailed") : null);
