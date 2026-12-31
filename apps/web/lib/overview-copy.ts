import type { Lang } from "./messages";

// Every sentence on the Overview screens (the funnel and its bottlenecks, the lists behind them, the pilot targets), in English and Hindi. A code in the
// address picks a sentence; nothing a crafted link carries is ever shown. The Hindi was written by the builder and is for a native reader to check
// (plan/followups.md, "From R1-M15 build").
type Pair = readonly [string, string];

const C = {
  // places
  navOverview: ["Overview", "ओवरव्यू"],
  overviewTitle: ["Overview", "ओवरव्यू"],
  back: ["Back to Overview", "ओवरव्यू पर वापस"],
  pilotLink: ["Pilot targets", "पायलट लक्ष्य"],
  pilotLinkSub: ["The four numbers the pilot is judged on.", "वे चार संख्याएँ जिन पर पायलट को परखा जाता है।"],
  stagesLink: ["Stages and Rules", "चरण और नियम"],

  // the period and when the figures were taken
  period: ["Period", "अवधि"],
  last7: ["Last 7 days", "पिछले 7 दिन"],
  last30: ["Last 30 days", "पिछले 30 दिन"],
  last90: ["Last 90 days", "पिछले 90 दिन"],
  asOf: ["Figures as of {time}", "आँकड़े {time} तक के"],
  asOfNote: ["They refresh every 15 minutes. Where a person stands now shows at once.", "ये हर 15 मिनट में ताज़ा होते हैं। कोई व्यक्ति अभी कहाँ है, यह तुरंत दिखता है।"],

  // the funnel
  funnel: ["From enquiry to qualified, last {n} days", "पूछताछ से योग्य तक, पिछले {n} दिन"],
  funnelSub: ["Each figure counts the enquiries made in this period and how far they have got. Open a figure to see the people.", "हर आँकड़ा इस अवधि की पूछताछ गिनता है और बताता है कि वे कहाँ तक पहुँचीं। लोगों को देखने के लिए आँकड़ा खोलें।"],
  fLeads: ["Enquiries", "पूछताछ"],
  fVerified: ["Verified", "सत्यापित"],
  fContacted: ["Contacted", "संपर्क हुआ"],
  fQualified: ["Qualified", "योग्य"],
  shareOf: ["{p}% of enquiries", "पूछताछ का {p}%"],
  noEnquiries: ["No enquiries in this period.", "इस अवधि में कोई पूछताछ नहीं।"],
  same: ["same", "बराबर"],
  wasN: ["was {n}", "पहले {n}"],
  qualifiedUndefined: ["No stage is marked Qualified yet, so this cannot be counted.", "अभी कोई चरण 'योग्य' चिह्नित नहीं है, इसलिए यह गिना नहीं जा सकता।"],
  qualifiedSetup: ["Mark one in Stages and Rules", "चरण और नियम में चिह्नित करें"],
  qualifiedAsk: ["The administrator marks it in Stages and Rules.", "प्रशासक इसे चरण और नियम में चिह्नित करता है।"],
  noStagesYet: ["No stages are set up yet.", "अभी कोई चरण नहीं बना।"],

  // applications left unfinished (R2-M3)
  draftsTitle: ["Recovered drafts", "बाद में पूरे हुए आवेदन"],
  draftsSub: ["Applications left unfinished in this period that were sent later.", "इस अवधि में अधूरे छूटे आवेदन जो बाद में भेजे गए।"],
  draftsOf: ["{n} of {m}", "{m} में से {n}"],
  draftsNone: ["No applications were left unfinished in this period.", "इस अवधि में कोई आवेदन अधूरा नहीं छूटा।"],

  // what needs a look
  alerts: ["Needs a look", "ध्यान दें"],
  aUntouched: ["Waiting over a day for a first call or message", "पहले फ़ोन या संदेश के लिए एक दिन से ज़्यादा से इंतज़ार में"],
  aUnassigned: ["Without a counsellor", "बिना काउंसलर के"],

  // the bottleneck view
  bottleneck: ["Where enquiries wait", "पूछताछ कहाँ रुकी है"],
  bottleneckSub: ["Each stage: most people past its target first, then most people waiting. Open a number to see the people.", "हर चरण: पहले वह जिसमें सबसे ज़्यादा लोग लक्ष्य से ज़्यादा रुके हैं, फिर वह जिसमें सबसे ज़्यादा लोग इंतज़ार में हैं। लोगों को देखने के लिए संख्या खोलें।"],
  stuckN: ["{n} past the {t} day target", "{t} दिन के लक्ष्य से ज़्यादा: {n}"],
  waitingN: ["{n} waiting", "{n} इंतज़ार में"],
  noTarget: ["No target set", "कोई लक्ष्य तय नहीं"],
  setTarget: ["Set one in Stages and Rules", "चरण और नियम में तय करें"],
  daysShort: ["{n} d", "{n} दिन"],
  medianWait: ["median wait", "आम इंतज़ार"],
  noOneWaiting: ["Nobody", "कोई नहीं"],

  // the lists
  tLeads: ["Enquiries", "पूछताछ"],
  tVerified: ["Verified enquiries", "सत्यापित पूछताछ"],
  tContacted: ["Contacted enquiries", "जिनसे संपर्क हुआ"],
  tQualified: ["Qualified enquiries", "योग्य पूछताछ"],
  tUnassigned: ["Without a counsellor", "बिना काउंसलर के"],
  tUntouched: ["Waiting for a first call or message", "पहले फ़ोन या संदेश के इंतज़ार में"],
  tWaiting: ["Waiting in {stage}", "'{stage}' में इंतज़ार में"],
  tStuck: ["Past the target in {stage}", "'{stage}' में लक्ष्य से ज़्यादा समय से"],
  listCount: ["In this list: {n}", "इस सूची में: {n}"],
  listNote: ["Names and stages only. Open a person for the rest.", "सिर्फ़ नाम और चरण। बाकी के लिए व्यक्ति को खोलें।"],
  noRows: ["Nobody is in this list.", "इस सूची में कोई नहीं।"],
  noOwner: ["No counsellor", "कोई काउंसलर नहीं"],
  inStageShort: ["in stage", "चरण में"],
  next: ["Next", "आगे"],
  previous: ["Previous", "पीछे"],
  noDrill: ["Your role sees the figures but not the people behind them.", "आपकी भूमिका आँकड़े देख सकती है, उनके पीछे के लोगों को नहीं।"],
  refused: ["You cannot open this.", "आप इसे नहीं खोल सकते।"],
  mfa: ["Finish the authenticator step first.", "पहले ऑथेंटिकेटर वाला चरण पूरा करें।"],
  badRange: ["That period is not valid.", "यह अवधि सही नहीं है।"],

  // the pilot targets
  pTitle: ["Pilot targets", "पायलट लक्ष्य"],
  pSub: ["The last {n} days up to yesterday, from this product's own records. Figures as of {time}.", "पिछले {n} दिन, कल तक, इस प्रोडक्ट के अपने रिकॉर्ड से। आँकड़े {time} तक के।"],
  sMet: ["Met", "पूरा हुआ"],
  sNotMet: ["Not met", "पूरा नहीं हुआ"],
  sNoData: ["No data yet", "अभी आँकड़े नहीं"],
  sNoBaseline: ["No baseline yet", "अभी आधार नहीं"],
  sTooFew: ["Too few enquiries yet", "अभी पूछताछ बहुत कम"],
  targetIs: ["Target: {t}", "लक्ष्य: {t}"],
  targetWord: ["target", "लक्ष्य"],

  aTitle: ["Counsellors using it every day", "काउंसलर रोज़ इस्तेमाल कर रहे हैं"],
  aTarget: ["above 90% of counsellors on duty log an action on each working day", "ड्यूटी पर 90% से ज़्यादा काउंसलर हर कार्य दिवस पर कोई काम दर्ज करें"],
  aRate: ["{p}% of counsellors on duty logged an action, over {n} working days.", "ड्यूटी पर {p}% काउंसलरों ने काम दर्ज किया, {n} कार्य दिवसों में।"],
  aDays: ["{a} of {n} working days were above 90%.", "{n} में से {a} कार्य दिवस 90% से ऊपर रहे।"],
  aNone: ["No working day to count yet.", "अभी गिनने लायक कोई कार्य दिवस नहीं।"],
  aClosed: ["{n} weekdays had no action from anyone and are counted as closed. There is no holiday list yet, so check them against the college calendar.", "{n} कार्य दिनों में किसी ने कोई काम दर्ज नहीं किया, इसलिए उन्हें बंद गिना गया है। अभी छुट्टियों की सूची नहीं है, इसलिए उन्हें कॉलेज के कैलेंडर से मिलाएँ।"],
  aDefine: ["On duty means holding the counsellor role that day. An action is a call, message, visit, note, follow-up or stage change on a profile that is still live. A working day is Monday to Saturday with at least one action by anyone. Today is left out.", "ड्यूटी पर होने का मतलब उस दिन काउंसलर की भूमिका होना है। काम का मतलब ऐसी प्रोफ़ाइल पर फ़ोन, संदेश, मुलाक़ात, नोट, फ़ॉलो-अप या चरण बदलना है जो अभी चालू है। कार्य दिवस सोमवार से शनिवार है, जिस दिन किसी ने कम से कम एक काम दर्ज किया। आज को छोड़ा गया है।"],
  aByDay: ["Show each working day", "हर कार्य दिवस दिखाएँ"],
  aDay: ["{a} of {n}", "{n} में से {a}"],

  uTitle: ["Enquiries without a counsellor", "बिना काउंसलर की पूछताछ"],
  uTarget: ["below 1% of all enquiries have no counsellor", "सारी पूछताछ के 1% से कम का कोई काउंसलर न हो"],
  uNow: ["{p}% have none now ({a} of {n}).", "अभी {p}% का कोई नहीं ({n} में से {a})।"],
  uPeak: ["Worst moment in the period: {p}% ({a} of {n}), on {d}.", "अवधि का सबसे ख़राब क्षण: {p}% ({n} में से {a}), {d} को।"],
  uNowCount: ["{a} of {n} have none now.", "अभी {n} में से {a} का कोई नहीं।"],
  minShort: ["min", "मिनट"],
  uTooFew: ["A share is shown from {min} enquiries; there are {n} so far.", "{min} पूछताछ से प्रतिशत दिखता है; अभी {n} हैं।"],
  uDefine: ["Every enquiry still live, however old. Restricted, frozen, deleted and merged profiles are left out.", "हर चालू पूछताछ, चाहे जितनी पुरानी हो। प्रतिबंधित, रुकी हुई, हटाई गई और मिलाई गई प्रोफ़ाइलें छोड़ी गई हैं।"],

  rTitle: ["First response time", "पहले जवाब का समय"],
  rTarget: ["half the baseline, or less", "आधार का आधा, या उससे कम"],
  rMedian: ["Half of the enquiries waited {m} minutes or less for a first call or message. {a} answered, {w} still waiting, counted at their wait so far.", "आधी पूछताछ ने पहले फ़ोन या संदेश के लिए {m} मिनट या उससे कम इंतज़ार किया। {a} को जवाब मिला, {w} अभी इंतज़ार में हैं, उन्हें अब तक के इंतज़ार से गिना गया है।"],
  rNoAnswers: ["No enquiries were made in this period.", "इस अवधि में कोई पूछताछ नहीं आई।"],
  rBaseline: ["Baseline: {b} minutes, measured {from} to {to}.", "आधार: {b} मिनट, {from} से {to} तक नापा गया।"],
  rTargetLine: ["Target: {t} minutes or less. Now a cut of {c}%.", "लक्ष्य: {t} मिनट या कम। अभी {c}% की कमी।"],
  rTargetSlower: ["Target: {t} minutes or less. Now slower than the baseline, so there is no cut yet.", "लक्ष्य: {t} मिनट या कम। अभी आधार से धीमा है, इसलिए अभी कोई कमी नहीं हुई।"],
  rTargetOnly: ["Target: {t} minutes or less.", "लक्ष्य: {t} मिनट या कम।"],
  rNoBaseline: ["No baseline yet. The college times its current process for two weeks, outside this product, and the figure is recorded here. Until then the target, half the baseline, has no number, and nothing is counted as met.", "अभी कोई आधार नहीं है। कॉलेज अपनी मौजूदा प्रक्रिया को दो हफ़्ते इस प्रोडक्ट के बाहर नापता है, और वह आँकड़ा यहाँ दर्ज होता है। तब तक लक्ष्य (आधार का आधा) की कोई संख्या नहीं बनती, और कुछ भी पूरा नहीं गिना जाता।"],
  rAskAdmin: ["The administrator records it in this page.", "प्रशासक इसे इसी पेज पर दर्ज करता है।"],
  rDefine: ["Minutes from the enquiry to the first outbound call or message by staff. A failed message and the system's automatic reply do not count.", "पूछताछ से स्टाफ़ के पहले बाहर जाने वाले फ़ोन या संदेश तक के मिनट। विफल संदेश और सिस्टम का अपना स्वचालित जवाब नहीं गिना जाता।"],
  rNote: ["Note: {note}", "टिप्पणी: {note}"],

  bfTitle: ["Record the baseline", "आधार दर्ज करें"],
  bfChange: ["Change or remove the baseline", "आधार बदलें या हटाएँ"],
  bfMinutes: ["Median minutes to first response", "पहले जवाब तक के मिनट (मध्य)"],
  bfMinutesHint: ["For each enquiry still waiting for a reply, count the minutes it has waited so far.", "हर ऐसी पूछताछ के लिए जिसका जवाब अभी तक नहीं मिला है, अब तक के इंतज़ार के मिनट गिनें।"],
  bfFrom: ["Measured from", "नापना शुरू"],
  bfTo: ["Measured to", "नापना ख़त्म"],
  bfNote: ["Note: where the figure came from", "टिप्पणी: आँकड़ा कहाँ से आया"],
  bfHint: ["Two weeks at least, ending today or earlier.", "कम से कम दो हफ़्ते, आज या उससे पहले ख़त्म।"],
  bfSave: ["Save the baseline", "आधार सहेजें"],
  bfClear: ["Remove the baseline", "आधार हटाएँ"],

  xTitle: ["Unauthorised access", "अनधिकृत पहुँच"],
  xDefine: ["Counted up to now, so a refusal made today shows at once.", "अभी तक गिना गया है, इसलिए आज का अस्वीकृत अनुरोध तुरंत दिखता है।"],
  xTarget: ["nothing found on review", "समीक्षा में कुछ न मिले"],
  xDenied: ["Refused requests: {n}", "अस्वीकृत अनुरोध: {n}"],
  xPriv: ["Privileged reads: {n}, of which break-glass: {b}", "विशेषाधिकार वाले पठन: {n}, जिनमें आपातकालीन पहुँच: {b}"],
  xRepeat: ["Refused three times or more: {list}", "तीन या अधिक बार अस्वीकृत: {list}"],
  xTimes: ["{name} ({n} times)", "{name} ({n} बार)"],
  xNone: ["Nothing refused and nothing privileged in this period.", "इस अवधि में कुछ अस्वीकृत नहीं हुआ और कोई विशेषाधिकार वाला पठन नहीं।"],
  xHidden: ["Not shown for your role. The director, the administrator and the DPO can read the audit log.", "आपकी भूमिका के लिए नहीं दिखता। निदेशक, प्रशासक और डीपीओ ऑडिट लॉग पढ़ सकते हैं।"],
  xReview: ["These are counts to take to the audit log. A count is not a finding.", "ये ऑडिट लॉग में देखने की गिनतियाँ हैं। गिनती कोई निष्कर्ष नहीं है।"],
  xSuite: ["The per-role scope tests on the deployed commit are run by the build pipeline or the runbook, and are not measured here.", "तैनात कमिट पर हर भूमिका के दायरे की जाँच बिल्ड पाइपलाइन या रनबुक चलाती है, यहाँ नापी नहीं जाती।"],

  doneBaseline: ["Baseline recorded.", "आधार दर्ज हुआ।"],
  doneCleared: ["Baseline removed.", "आधार हटा दिया गया।"],
  errBadMinutes: ["Enter the minutes as a number above zero.", "मिनट को शून्य से बड़ी संख्या में लिखें।"],
  errBadDates: ["Check the two dates.", "दोनों तारीख़ें जाँचें।"],
  errFuture: ["The period cannot end in the future.", "अवधि भविष्य में ख़त्म नहीं हो सकती।"],
  errShort: ["The period must be at least two weeks.", "अवधि कम से कम दो हफ़्ते की होनी चाहिए।"],
  errNote: ["The note is too long: 200 characters at most.", "टिप्पणी बहुत लंबी है: ज़्यादा से ज़्यादा 200 अक्षर।"],
  errNotPermitted: ["Only the administrator, with the authenticator step done, can record it.", "इसे सिर्फ़ प्रशासक दर्ज कर सकता है, ऑथेंटिकेटर वाला चरण पूरा करके।"],
  errFailed: ["That did not work. Nothing was changed.", "यह नहीं हो सका। कुछ नहीं बदला।"],
} as const satisfies Record<string, Pair>;

export type OverviewKey = keyof typeof C;

export const otext = (lang: Lang, key: OverviewKey): string => C[key][lang === "hi" ? 1 : 0];
export const overviewCopy = (lang: Lang) => (key: OverviewKey): string => otext(lang, key);
export const ofill = (s: string, v: Record<string, string | number>): string => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ""));
/** Every key with both of its sentences, for the copy test. */
export const OVERVIEW_PAIRS: Record<string, Pair> = C;

const DONE: Record<string, OverviewKey> = { baseline: "doneBaseline", cleared: "doneCleared" };
const ERRORS: Record<string, OverviewKey> = {
  bad_minutes: "errBadMinutes", bad_dates: "errBadDates", future: "errFuture", short_window: "errShort", bad_note: "errNote", not_permitted: "errNotPermitted", forbidden: "errNotPermitted",
  mfa_required: "errNotPermitted", bad_input: "errBadMinutes", failed: "errFailed",
};
/** The sentence for a ?done= code, or null for one we do not know. */
export const overviewDone = (code: string | undefined, lang: Lang): string | null => (code && DONE[code] ? otext(lang, DONE[code]) : null);
/** The sentence for an ?error= code. A code we do not know reads as a plain failure. */
export const overviewError = (code: string | undefined, lang: Lang): string | null => (code ? otext(lang, ERRORS[code] ?? "errFailed") : null);

/** The title of a list: a figure's own name, or "waiting in" / "past the target in" a stage. */
export const listTitle = (lang: Lang, kind: string, stage: string): string => {
  const keys: Record<string, OverviewKey> = { leads: "tLeads", verified: "tVerified", contacted: "tContacted", qualified: "tQualified", unassigned: "tUnassigned", untouched: "tUntouched" };
  if (kind === "waiting" || kind === "stuck") return ofill(otext(lang, kind === "waiting" ? "tWaiting" : "tStuck"), { stage });
  return otext(lang, keys[kind] ?? "tLeads");
};
