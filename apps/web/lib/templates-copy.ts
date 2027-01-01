import { errorNotice } from "./leads-copy";
import type { Lang } from "./messages";

// The words of the Templates and DLT pages (R3-M3): [English, Hindi] pairs. Nothing here says New Age sent anything to a portal:
// the pages record what a person did there.
const WORDS = {
  title: ["Message templates", "संदेश टेम्पलेट"],
  sub: ["Record here what the DLT portal and Meta decided. Saving or approving a template sends nothing.", "DLT पोर्टल और Meta ने जो तय किया, वह यहाँ दर्ज करें। टेम्पलेट सहेजने या मंज़ूर करने से कुछ नहीं भेजा जाता।"],
  none: ["There are no templates yet.", "अभी कोई टेम्पलेट नहीं है।"],
  noneHere: ["No template is in this state.", "इस स्थिति में कोई टेम्पलेट नहीं है।"],
  newTemplate: ["New template", "नया टेम्पलेट"],
  hiVersion: ["Hindi version", "हिन्दी संस्करण"],
  enVersion: ["English version", "अंग्रेज़ी संस्करण"],
  narrow: ["Show", "दिखाएँ"],
  fAll: ["All", "सभी"],
  fDraft: ["Drafts", "मसौदे"],
  fSubmitted: ["Submitted", "जमा किए"],
  fApproved: ["Approved", "मंज़ूर"],
  fRefused: ["Refused", "नामंज़ूर"],
  addHi: ["Add the Hindi version", "हिन्दी संस्करण जोड़ें"],
  addEn: ["Add the English version", "अंग्रेज़ी संस्करण जोड़ें"],
  addHiFor: ["Add the Hindi version of {name}", "{name} का हिन्दी संस्करण जोड़ें"],
  addEnFor: ["Add the English version of {name}", "{name} का अंग्रेज़ी संस्करण जोड़ें"],
  open: ["Open {name}, {language}", "{name}, {language} खोलें"],
  english: ["English", "अंग्रेज़ी"],
  hindi: ["Hindi", "हिन्दी"],
  sDraft: ["Draft", "मसौदा"],
  sSubmitted: ["Submitted", "जमा किया"],
  sApproved: ["Approved", "मंज़ूर"],
  sRefused: ["Refused", "नामंज़ूर"],
  sPaused: ["Paused", "रुका हुआ"],
  sOff: ["Off", "बंद"],
  dltId: ["DLT id", "DLT आईडी"],
  dltHeader: ["Header", "हेडर"],
  waName: ["Name in Meta", "Meta में नाम"],

  code: ["Code", "कोड"],
  codeHint: ["Lowercase letters, digits and underscores, starting with a letter.", "छोटे अक्षर, अंक और अंडरस्कोर, शुरुआत अक्षर से।"],
  codeFixed: ["The code, channel and language cannot change after the first save.", "पहली बार सहेजने के बाद कोड, चैनल और भाषा नहीं बदल सकते।"],
  name: ["Name", "नाम"],
  channel: ["Channel", "चैनल"],
  language: ["Language", "भाषा"],
  category: ["Kind of message", "संदेश का प्रकार"],
  categoryHint: ["Service is about the person's own enquiry or application. Marketing needs its own agreement and never goes to a minor's profile. A sign-in code is the one-time code.", "सेवा व्यक्ति की अपनी पूछताछ या आवेदन के बारे में है। मार्केटिंग के लिए अलग सहमति चाहिए और वह नाबालिग की प्रोफ़ाइल पर नहीं जाती। साइन-इन कोड एक बार का कोड है।"],
  catUtility: ["Service", "सेवा"],
  catMarketing: ["Marketing", "मार्केटिंग"],
  catAuthentication: ["Sign-in code", "साइन-इन कोड"],
  subject: ["Subject (email only)", "विषय (केवल ईमेल)"],
  body: ["Text", "पाठ"],
  bodyHint: ["Where a value goes: {#var#} in an SMS, {{1}} {{2}} in WhatsApp and email. End the text with {{ref}}: it becomes the person's enquiry reference. An SMS must match the text registered on the DLT portal. A marketing text also needs {{withdraw}}: it becomes the link that stops these messages. In WhatsApp the reference and the link are the last two values.", "जहाँ मान आता है: SMS में {#var#}, WhatsApp और ईमेल में {{1}} {{2}}। पाठ के अंत में {{ref}} रखें: वह व्यक्ति का पूछताछ संदर्भ बन जाता है। SMS का पाठ DLT पोर्टल पर दर्ज पाठ से मेल खाना चाहिए। मार्केटिंग संदेश के पाठ में {{withdraw}} भी चाहिए: वह ये संदेश बंद करने का लिंक बन जाता है। WhatsApp में संदर्भ और लिंक अंतिम दो मान होते हैं।"],
  fromText: ["The {language} text, to translate from", "अनुवाद के लिए {language} पाठ"],
  system: ["The system uses it for", "सिस्टम इसे किसलिए उपयोग करता है"],
  sysNone: ["Nothing", "किसी काम के लिए नहीं"],
  sysUnknown: ["Reply to unknown numbers", "अनजान नंबर का जवाब"],
  sysOtp: ["Sign-in code when SMS fails", "SMS न पहुँचे तो साइन-इन कोड"],
  sysBreach: ["Breach notice", "प्रभावितों को उल्लंघन की सूचना"],
  sysDraft: ["Application reminder", "अधूरे आवेदन की याद दिलाना"],
  sysFee: ["Unpaid fee reminder", "बकाया आवेदन फ़ीस की याद दिलाना"],
  sysDocuments: ["Asking for documents", "दस्तावेज़ माँगना"],
  sysSeatLost: ["Payment that got no seat", "भुगतान पर सीट न मिलना"],
  seatLostHint: ["Sent by itself when the last seat was gone before an admission payment reached the college. Say that the whole amount is being returned, but not how much or when. A service text with nothing to fill in.", "प्रवेश फ़ीस के भुगतान के कॉलेज तक पहुँचने से पहले आख़िरी सीट भर चुकी हो, तो अपने आप भेजा जाता है। लिखें कि पूरी रकम लौटाई जा रही है, पर कितनी या कब, यह न लिखें। बिना मान वाला सेवा पाठ।"],
  resumeHint: ["The text must carry {{resume}}: it becomes the link back to the person's unfinished application, or to their account for an unpaid fee.", "पाठ में {{resume}} होना चाहिए: वह व्यक्ति के अधूरे आवेदन पर, या बकाया फ़ीस के लिए उनके खाते पर, लौटने का लिंक बन जाता है।"],
  documentsHint: ["A service text with no values. Name no document in it: say to sign in, and paste this address:", "बिना मान वाला सेवा पाठ। इसमें किसी दस्तावेज़ का नाम न लिखें: साइन इन करने को कहें, और यह पता चिपकाएँ:"],
  saveDraft: ["Save draft", "मसौदा सहेजें"],

  back: ["All templates", "सभी टेम्पलेट"],
  usedFor: ["What it is used for", "इसका उपयोग"],
  textHeading: ["The text", "पाठ"],
  editHeading: ["Change the text", "पाठ बदलें"],
  historyHeading: ["History", "इतिहास"],
  moveHeading: ["Record what happened", "जो हुआ वह दर्ज करें"],
  changeHeading: ["Change its state", "स्थिति बदलें"],
  refusedHeading: ["Why it was refused", "नामंज़ूर क्यों हुआ"],
  fixedSubmitted: ["This text is submitted, so it cannot be edited while the answer is awaited.", "यह पाठ जमा किया जा चुका है, इसलिए जवाब आने तक इसे बदला नहीं जा सकता।"],
  fixedApproved: ["This text is approved, so it cannot be edited. A changed text has to be approved again.", "यह पाठ मंज़ूर है, इसलिए इसे बदला नहीं जा सकता। बदले हुए पाठ को दोबारा मंज़ूरी चाहिए।"],
  fixedPaused: ["This text is paused, so it cannot be edited.", "यह पाठ रोका गया है, इसलिए इसे बदला नहीं जा सकता।"],
  fixedSystem: ["Only the administrator changes the sign-in code and breach notice texts.", "साइन-इन कोड और उल्लंघन सूचना के पाठ केवल एडमिनिस्ट्रेटर बदलते हैं।"],
  whoSubmits: ["The marketing manager submits it.", "इसे मार्केटिंग प्रबंधक जमा करते हैं।"],
  whoRecords: ["The marketing manager records what happens next.", "आगे जो हो, उसे मार्केटिंग प्रबंधक दर्ज करते हैं।"],
  drafted: ["Drafted by {name}", "{name} ने मसौदा बनाया"],
  changed: ["Last changed", "अंतिम बदलाव"],
  submitted: ["Submitted", "जमा किया"],
  approved: ["Approved", "मंज़ूर"],
  refused: ["Refused", "नामंज़ूर"],
  paused: ["Paused", "रोका गया"],
  submittedBy: ["Submitted by {name}", "{name} ने जमा करना दर्ज किया"],
  approvedBy: ["Approved by {name}", "{name} ने मंज़ूरी दर्ज की"],
  refusedBy: ["Refused, recorded by {name}", "{name} ने नामंज़ूरी दर्ज की"],
  pausedBy: ["Paused, recorded by {name}", "{name} ने रोकना दर्ज किया"],

  submitDlt: ["Submitted to the DLT portal", "DLT पोर्टल पर जमा कर दिया"],
  submitMeta: ["Submitted to Meta", "Meta को जमा कर दिया"],
  approveSms: ["Approved by the DLT portal", "DLT पोर्टल ने मंज़ूर किया"],
  approveWa: ["Approved by Meta", "Meta ने मंज़ूर किया"],
  approveEmail: ["Approve", "मंज़ूर करें"],
  dltTemplateId: ["DLT template id", "DLT टेम्पलेट आईडी"],
  dltSender: ["DLT sender header", "DLT सेंडर हेडर"],
  dltClass: ["DLT class", "DLT श्रेणी"],
  choose: ["Choose", "चुनें"],
  dltPromotional: ["Promotional", "प्रमोशनल"],
  dltServiceImplicit: ["Service, implied consent", "सेवा, निहित सहमति"],
  dltServiceExplicit: ["Service, explicit consent", "सेवा, स्पष्ट सहमति"],
  dltTransactional: ["Transactional", "ट्रांज़ैक्शनल"],
  waTemplateName: ["WhatsApp template name in Meta", "Meta में WhatsApp टेम्पलेट का नाम"],
  note: ["Reason it was refused", "नामंज़ूर होने का कारण"],
  reject: ["Refused", "नामंज़ूर हुआ"],
  pause: ["Paused by Meta", "Meta ने रोक दिया"],
  reopen: ["Back to draft", "वापस मसौदा बनाएँ"],
  off: ["Switch off", "बंद करें"],
  on: ["Switch on", "चालू करें"],

  // What a move or a save leaves on the page.
  saved: ["Draft saved.", "मसौदा सहेज लिया गया।"],
  moved_submit_sms: ["Recorded as submitted to the DLT portal.", "DLT पोर्टल पर जमा करना दर्ज हो गया।"],
  moved_submit_whatsapp: ["Recorded as submitted to Meta.", "Meta को जमा करना दर्ज हो गया।"],
  moved_submit: ["Recorded as submitted.", "जमा करना दर्ज हो गया।"],
  moved_approve: ["Approved. It can be picked when a message is sent.", "मंज़ूर। संदेश भेजते समय इसे चुना जा सकता है।"],
  moved_reject: ["Recorded as refused, with the reason.", "कारण के साथ नामंज़ूरी दर्ज हो गई।"],
  moved_pause: ["Recorded as paused.", "रोकना दर्ज हो गया।"],
  moved_reopen: ["It is a draft again.", "यह फिर से मसौदा है।"],
  moved_off: ["Switched off. It is not offered for sending.", "बंद कर दिया। भेजने के लिए अब यह नहीं दिखेगा।"],
  moved_on: ["Switched on.", "चालू कर दिया।"],

  // Refusals.
  cannot_publish: ["Only the marketing manager or the administrator can do that.", "यह केवल मार्केटिंग प्रबंधक या एडमिनिस्ट्रेटर कर सकते हैं।"],
  setup_only: ["Only the administrator changes the sign-in code and breach notice texts.", "साइन-इन कोड और उल्लंघन सूचना के पाठ केवल एडमिनिस्ट्रेटर बदलते हैं।"],
  locked: ["This text is submitted, approved or paused, so its words cannot change. Take it back to draft first.", "यह पाठ जमा, मंज़ूर या रोका गया है, इसलिए इसके शब्द नहीं बदल सकते। पहले इसे मसौदे में लौटाएँ।"],
  changed_since: ["Someone changed this text after you opened it. Read it as it is now, then decide.", "आपके खोलने के बाद किसी ने यह पाठ बदल दिया। इसे अभी की स्थिति में पढ़ें, फिर तय करें।"],
  bad_state: ["That cannot be done in the state this text is in now.", "इस पाठ की अभी की स्थिति में यह नहीं किया जा सकता।"],
  note_required: ["Write the reason it was refused, so the person who drafted it can correct it.", "नामंज़ूर होने का कारण लिखें, ताकि मसौदा बनाने वाले उसे सुधार सकें।"],
  use_taken: ["Another text is already in use for this system job, channel and language. Switch that one off first.", "इस सिस्टम काम, चैनल और भाषा के लिए कोई दूसरा पाठ पहले से उपयोग में है। पहले उसे बंद करें।"],
  not_found: ["That template is not there.", "वह टेम्पलेट मौजूद नहीं है।"],
  tpl_dlt_class_missing: ["Choose the DLT class.", "DLT श्रेणी चुनें।"],
  bad_words: ["The text and its values do not match, or a value is missing in the text.", "पाठ और उसके मान मेल नहीं खाते, या पाठ में कोई मान नहीं है।"],
  needs_reference: ["Every text needs {{ref}}, the place where the person's enquiry reference goes. Put it at the end, and in the registered text too.", "हर पाठ में {{ref}} चाहिए, जहाँ व्यक्ति का पूछताछ संदर्भ आता है। उसे अंत में रखें, और दर्ज पाठ में भी।"],
  needs_withdraw_link: ["Every marketing text needs {{withdraw}}, the place where the link that stops these messages goes. Put it on a line of its own at the end, and in the registered text too.", "हर मार्केटिंग संदेश के पाठ में {{withdraw}} चाहिए, जहाँ ये संदेश बंद करने का लिंक आता है। उसे अंत में अलग पंक्ति में रखें, और दर्ज पाठ में भी।"],
  withdraw_link_not_allowed: ["Only a marketing text carries {{withdraw}}. Take it out of this text.", "{{withdraw}} केवल मार्केटिंग संदेश के पाठ में आता है। इसे इस पाठ से हटा दें।"],
  tpl_dlt_id: ["DLT template id: 10 to 25 digits.", "DLT टेम्पलेट आईडी: 10 से 25 अंक।"],
  tpl_dlt_header: ["DLT sender header: 3 to 11 letters or digits.", "DLT सेंडर हेडर: 3 से 11 अक्षर या अंक।"],
  tpl_wa_name: ["WhatsApp template name: lowercase letters, digits and underscores, starting with a letter.", "WhatsApp टेम्पलेट का नाम: छोटे अक्षर, अंक और अंडरस्कोर, शुरुआत अक्षर से।"],
  tpl_code: ["Code: lowercase letters, digits and underscores, starting with a letter.", "कोड: छोटे अक्षर, अंक और अंडरस्कोर, शुरुआत अक्षर से।"],
  tpl_name: ["Name: 1 to 80 characters.", "नाम: 1 से 80 अक्षर।"],
  tpl_subject: ["Subject: 1 to 200 characters.", "विषय: 1 से 200 अक्षर।"],
  tpl_body: ["Text: 1 to 1600 characters.", "पाठ: 1 से 1600 अक्षर।"],
  tpl_dlt_class: ["DLT class: a promotional SMS must be marketing, and a marketing SMS must be promotional.", "DLT श्रेणी: प्रमोशनल SMS मार्केटिंग ही हो सकता है, और मार्केटिंग SMS प्रमोशनल ही।"],
  tpl_system: ["The system use does not fit this text. The reply to an unknown number has no values and is a service SMS or WhatsApp text. The sign-in code is a WhatsApp sign-in code text with one value. The notice of a breach is a utility SMS or email text with five values. The reminder for an unfinished application is a utility text with no values. The message about documents is a service text with no values, and so is the one about a payment that got no seat.", "सिस्टम का उपयोग इस पाठ से मेल नहीं खाता। अनजान नंबर का जवाब बिना मान का सेवा SMS या WhatsApp पाठ होता है। साइन-इन कोड एक मान वाला WhatsApp साइन-इन कोड पाठ होता है। उल्लंघन की सूचना पाँच मानों वाला उपयोगिता SMS या ईमेल पाठ है। अधूरे आवेदन की याद बिना मान वाला उपयोगिता पाठ है। दस्तावेज़ माँगने का संदेश बिना मान वाला सेवा पाठ है, और भुगतान पर सीट न मिलने का संदेश भी।"],
  tpl_duplicate: ["A template with this code and language already exists, or another one in use already has this system job. Change the code.", "इसी कोड और भाषा का टेम्पलेट पहले से है, या कोई और उपयोग में टेम्पलेट यही सिस्टम का काम करता है। कोड बदलें।"],
  tpl_needs_resume: ["The reminder for an unfinished application needs {{resume}} in its text, where the link back goes. So does the one for an unpaid fee.", "अधूरे आवेदन की याद के पाठ में {{resume}} चाहिए, जहाँ लौटने का लिंक आता है। बकाया फ़ीस की याद में भी।"],
  tpl_resume_only: ["Only the reminder for an unfinished application may carry {{resume}}, and the one for an unpaid fee. Take it out of this text, or choose that use.", "{{resume}} केवल अधूरे आवेदन या बकाया फ़ीस की याद के पाठ में आ सकता है। इसे इस पाठ से हटाएँ, या वही उपयोग चुनें।"],
} as const satisfies Record<string, readonly [string, string]>;

export type TplKey = keyof typeof WORDS;

export const tpl = (lang: Lang) => (key: TplKey): string => WORDS[key][lang === "hi" ? 1 : 0];
export const fillName = (text: string, values: Record<string, string>): string => text.replace(/\{(\w+)\}/g, (all, k: string) => values[k] ?? all);

// A refusal with words of its own here; the rest (a second factor, no access, a failure) are the same words the other staff pages use.
const OWN = [
  "cannot_publish", "setup_only", "locked", "bad_state", "note_required", "use_taken", "not_found", "tpl_dlt_class_missing", "bad_words", "needs_reference", "needs_withdraw_link",
  "withdraw_link_not_allowed", "tpl_dlt_id", "tpl_dlt_header", "tpl_wa_name", "tpl_code", "tpl_name", "tpl_subject", "tpl_body", "tpl_dlt_class", "tpl_system", "tpl_duplicate", "tpl_needs_resume", "tpl_resume_only",
] as const;

export const errorText = (code: string | undefined, lang: Lang): string | null => {
  if (!code) return null;
  if (code === "changed") return tpl(lang)("changed_since");
  const own = OWN.find((k) => k === code);
  return own ? tpl(lang)(own) : errorNotice(code, lang);
};

const DONE = ["saved", "moved_submit", "moved_submit_sms", "moved_submit_whatsapp", "moved_approve", "moved_reject", "moved_pause", "moved_reopen", "moved_off", "moved_on"] as const;
export const moveDone = (code: string | undefined, lang: Lang): string | null => {
  const key = DONE.find((k) => k === code);
  return key ? tpl(lang)(key) : null;
};
