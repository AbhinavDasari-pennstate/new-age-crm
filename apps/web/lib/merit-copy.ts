import type { Category, Conversion, Horizontal, Part, Rules, TieBreak } from "@newage/core/merit";
import type { Lang } from "./messages";

// Every word of the Seat Matrix and the merit rules, English and Hindi. The merit list pages add theirs here. The Hindi wants a native
// reader before a college sees it (plan/followups.md).
type Pair = readonly [string, string];
const pick = (lang: Lang, p: Pair): string => p[lang === "hi" ? 1 : 0];

const C = {
  title: ["Seat Matrix", "सीट तालिका"],
  sub: ["Intake {year}, as on {day}", "सत्र {year}, {day} की स्थिति"],
  intake: ["Intake", "सत्र"],
  showIntake: ["Show", "दिखाएँ"],
  noIntake: ["There is no intake yet.", "अभी कोई सत्र नहीं है।"],
  noAccess: ["You cannot open the Seat Matrix.", "आप सीट तालिका नहीं खोल सकते।"],
  noProgramme: ["No programme is assigned to you yet.", "आपको अभी कोई कार्यक्रम नहीं सौंपा गया है।"],
  noProgrammes: ["There is no programme yet.", "अभी कोई कार्यक्रम नहीं है।"],
  unfinished: ["Finish the authenticator step to open the Seat Matrix.", "सीट तालिका खोलने के लिए ऑथेंटिकेटर सेट करें।"],
  finish: ["Finish the authenticator step", "ऑथेंटिकेटर सेट करें"],
  noSeats: ["No seats are set yet.", "अभी कोई सीट तय नहीं की गई है।"],
  setFor: ["Set the seats of {name}", "{name} की सीटें तय करें"],
  programme: ["Programme", "कार्यक्रम"],
  marginHeading: ["Left", "खाली"],
  allProgrammes: ["All programmes", "सभी कार्यक्रम"],
  allSeats: ["All seats", "कुल सीटें"],
  colSeats: ["Seats", "सीटें"],
  colLeft: ["Left", "खाली"],
  colTaken: ["Taken", "भरी"],
  left: ["{n} left", "{n} खाली"],
  published: ["Published {day}", "सूची {day} को जारी"],
  noList: ["No list yet", "अभी कोई सूची नहीं"],
  noSeatsRow: ["No seats set", "सीटें तय नहीं"],
  caption: ["Seats by programme", "कार्यक्रम के अनुसार सीटें"],
  key: ["Left: seats not yet given on a published list.", "खाली: वे सीटें जो किसी जारी सूची में अभी नहीं दी गई हैं।"],
  figures: ["In brief", "संक्षेप में"],
  totalSeats: ["Seats in all", "कुल सीटें"],
  takenFigure: ["Seats taken", "भरी सीटें"],
  percentTaken: ["Percent taken", "भरी सीटों का प्रतिशत"],
  openPairs: ["Categories with seats left, 5 days or fewer to the closing date", "आख़िरी तारीख़ में 5 दिन या कम, और सीटें खाली वाली श्रेणियाँ"],

  back: ["All programmes", "सभी कार्यक्रम"],
  seats: ["Seats", "सीटें"],
  quotas: ["Quota", "कोटा"],
  saveSeats: ["Save the seats", "सीटें सहेजें"],
  h_none: ["Ordinary seats", "साधारण सीटें"],
  h_pwd: ["Disability", "दिव्यांग"],
  h_women: ["Women", "महिलाएँ"],
  h_defence: ["Defence", "रक्षा"],
  takenLeft: ["{taken} taken, {left} left", "{taken} भरी, {left} खाली"],
  seatsSaved: ["Seats saved.", "सीटें सहेज ली गईं।"],
  seatsBadInput: ["Use whole numbers from 0 to 10,000. Nothing was changed.", "0 से 10,000 तक की पूरी संख्या लिखें। कुछ नहीं बदला।"],
  belowFilled: ["Fewer than the published list has given. Nothing was changed.", "जारी सूची में दी गई सीटों से कम नहीं कर सकते। कुछ नहीं बदला।"],
  belowFilledSetup: [
    "A list of these seats is published, so seats can be added and not taken away here. Ask the director.",
    "इन सीटों की सूची जारी हो चुकी है, इसलिए यहाँ सीटें बढ़ाई जा सकती हैं, घटाई नहीं। निदेशक से कहें।",
  ],

  rules: ["Rules", "नियम"],
  ruleVersion: ["Version {n}, saved by {name} on {when}", "संस्करण {n}, {name} ने {when} को सहेजा"],
  noRules: ["No rules yet.", "अभी कोई नियम नहीं है।"],
  changeRules: ["Change the rules", "नियम बदलें"],
  setRules: ["Set the rules", "नियम तय करें"],
  weights: ["Weights, adding to 100", "भार, कुल 100"],
  w_class_10: ["Class 10 marks", "कक्षा 10 के अंक"],
  w_class_12: ["Class 12 marks", "कक्षा 12 के अंक"],
  w_degree: ["Degree marks", "डिग्री के अंक"],
  w_entrance: ["Entrance score", "प्रवेश परीक्षा का स्कोर"],
  outOf: ["Highest possible entrance score", "प्रवेश परीक्षा के अधिकतम अंक"],
  ties: ["Same score: which comes first", "बराबर स्कोर पर: पहले कौन"],
  tie1: ["First", "पहला"],
  tie2: ["Second", "दूसरा"],
  tie3: ["Third", "तीसरा"],
  tie4: ["Fourth", "चौथा"],
  tie5: ["Fifth", "पाँचवाँ"],
  tie6: ["Sixth", "छठा"],
  nothing: ["Nothing", "कुछ नहीं"],
  conversions: ["Seats nobody takes", "जो सीटें कोई न ले"],
  from: ["Seats nobody takes in", "किस श्रेणी की खाली सीटें"],
  to: ["go to", "किसे मिलें"],
  toSame: ["ordinary seats, same category", "साधारण सीटें, वही श्रेणी"],
  saveRules: ["Save the rules", "नियम सहेजें"],
  rulesSaved: ["Saved as a new version. A draft merit list made earlier must be made again.", "नया संस्करण सहेज लिया। पहले बनी मेरिट सूची का मसौदा दोबारा बनाना होगा।"],
  rulesSame: ["These are already the rules. Nothing was changed.", "नियम पहले से यही हैं। कुछ नहीं बदला।"],
  rulesChanged: ["Somebody else saved the rules since you opened this page. Read them above, then save again.", "आपके पेज खोलने के बाद किसी और ने नियम सहेजे हैं। ऊपर पढ़ें, फिर सहेजें।"],
  rulesRefused: ["The rules were not saved. See the note beside the field.", "नियम नहीं सहेजे गए। बॉक्स के पास लिखी बात देखें।"],
  p_bad_shape: ["The form did not arrive whole. Try again.", "फ़ॉर्म पूरा नहीं पहुँचा। फिर कोशिश करें।"],
  p_bad_weight: ["Each weight is a whole number from 1 to 100, or empty.", "हर भार 1 से 100 तक की पूरी संख्या हो, या खाली छोड़ें।"],
  p_weights_sum: ["The weights must add up to 100.", "भार का कुल 100 होना चाहिए।"],
  p_tie_breaks: ["Choose each rule once.", "हर नियम एक ही बार चुनें।"],
  p_entrance_out_of: ["Give the highest possible entrance score when the entrance score is used, and leave it empty when it is not.", "प्रवेश परीक्षा का स्कोर इस्तेमाल हो तो अधिकतम अंक लिखें, नहीं तो खाली छोड़ें।"],
  p_conversions: ["Give both sides of a row, send a category to another category, and send disability, women and defence seats to the same category.", "पंक्ति के दोनों बॉक्स भरें, श्रेणी की सीटें दूसरी श्रेणी को दें, और दिव्यांग, महिला और रक्षा की सीटें उसी श्रेणी को दें।"],
  earlier: ["Earlier versions", "पुराने संस्करण"],
  failed: ["That did not work. Try again.", "यह नहीं हो पाया। फिर कोशिश करें।"],
  refused: ["You cannot change this.", "आप इसे नहीं बदल सकते।"],
  noPage: ["You cannot open this programme's seats and rules.", "आप इस कार्यक्रम की सीटें और नियम नहीं खोल सकते।"],
} as const satisfies Record<string, Pair>;

export type MeritKey = keyof typeof C;
export const merit = (lang: Lang) => (key: MeritKey): string => pick(lang, C[key]);
export const mfill = (text: string, values: Record<string, string | number>): string => text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));

const CATEGORY: Record<Category, Pair> = { gen: ["General", "सामान्य"], ews: ["EWS", "ईडब्ल्यूएस"], obc_ncl: ["OBC", "ओबीसी"], sc: ["SC", "एससी"], st: ["ST", "एसटी"] };
export const categoryShort = (lang: Lang, c: Category): string => pick(lang, CATEGORY[c]);

const PART: Record<Part, Pair> = { class_10: ["Class 10 marks", "कक्षा 10 के अंक"], class_12: ["Class 12 marks", "कक्षा 12 के अंक"], degree: ["degree marks", "डिग्री के अंक"], entrance: ["entrance score", "प्रवेश परीक्षा का स्कोर"] };
const TIE: Record<TieBreak, Pair> = {
  class_10: ["higher Class 10 marks", "कक्षा 10 के अधिक अंक"],
  class_12: ["higher Class 12 marks", "कक्षा 12 के अधिक अंक"],
  degree: ["higher degree marks", "डिग्री के अधिक अंक"],
  entrance: ["higher entrance score", "प्रवेश परीक्षा का अधिक स्कोर"],
  older: ["the older applicant", "बड़ी उम्र का आवेदक"],
  applied_first: ["whoever applied first", "पहले आवेदन करने वाला"],
};
export const tieName = (lang: Lang, t: TieBreak): string => pick(lang, TIE[t]);
const OTHERS: Record<Horizontal, Pair> = { pwd: ["disability seats", "दिव्यांगता वाली सीटें"], women: ["seats for women", "महिलाओं की सीटें"], defence: ["defence seats", "रक्षा वाली सीटें"] };
const isHorizontal = (v: string): v is Horizontal => v === "pwd" || v === "women" || v === "defence";

function conversionWords(c: Conversion, lang: Lang): string {
  if (isHorizontal(c.from)) return lang === "hi" ? `${pick(lang, OTHERS[c.from])} उसी श्रेणी की साधारण सीटों को` : `${pick(lang, OTHERS[c.from])} go to the ordinary seats of the same category`;
  const from = categoryShort(lang, c.from);
  const to = categoryShort(lang, c.to as Category);
  return lang === "hi" ? `${from} की सीटें ${to} को` : `${from} seats go to ${to}`;
}

/** The rules of a programme as a person would say them: the score, the ties, and what happens to seats nobody takes. */
export function ruleLines(rules: Rules, lang: Lang): string[] {
  const hi = lang === "hi";
  const outOf = rules.entrance_out_of === undefined ? "" : hi ? ` (${rules.entrance_out_of} में से)` : ` (out of ${rules.entrance_out_of})`;
  const weights = (Object.keys(PART) as Part[])
    .filter((p) => rules.weights[p] !== undefined)
    .map((p) => `${pick(lang, PART[p])} ${rules.weights[p]}${p === "entrance" ? outOf : ""}`)
    .join(", ");
  const score = hi ? `मेरिट स्कोर 100 में से: ${weights}।` : `Merit score out of 100: ${weights}.`;

  // A highest score is also named where the entrance score only breaks a tie.
  const named = (t: TieBreak) => tieName(lang, t) + (t === "entrance" && rules.weights.entrance === undefined ? outOf : "");
  const ties = rules.tie_breaks.map(named);
  const tied = hi
    ? `बराबर स्कोर पर: ${[...ties.map((t, i) => `${i === 0 ? "पहले" : "फिर"} ${t}`), ties.length ? "फिर छोटा आवेदन नंबर" : "पहले छोटा आवेदन नंबर"].join(", ")}।`
    : `Same score: ${ties.length ? [`${ties[0]} first`, ...ties.slice(1).map((t) => `then ${t}`), "then the lower application number"].join(", ") : "the lower application number first"}.`;

  let rest: string;
  if (rules.conversions.length === 0) rest = hi ? "खाली रह जाने वाली सीटें खाली ही रहती हैं।" : "Seats nobody takes stay empty.";
  else {
    // A category's seats leave it only when nobody of that category waits; disability, women and defence seats have no such condition.
    const waits = rules.conversions.some((c) => !isHorizontal(c.from));
    const note = !waits ? "" : hi ? " (किसी श्रेणी की सीटें तभी दूसरी जगह जाती हैं जब उस श्रेणी का कोई आवेदक इंतज़ार में न हो)" : " (a category's seats move only when nobody of that category is waiting)";
    const list = rules.conversions.map((c) => conversionWords(c, lang)).join("; ");
    rest = hi ? `खाली रह जाने वाली सीटें${note}: ${list}।` : `Seats nobody takes${note}: ${list}.`;
  }
  return [score, tied, rest];
}
