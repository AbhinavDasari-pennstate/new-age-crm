import type { Category, Conversion, Horizontal, Part, Rules, TieBreak } from "@newage/core/merit";
import { quotaName } from "./applications-copy";
import { fmtCount } from "./count";
import type { Lang } from "./messages";
import type { Quota } from "./seat-matrix";

// Every word of the Seat Matrix and the merit rules, English and Hindi. The merit list pages add theirs here. The Hindi wants a native
// reader before a college sees it (plan/followups.md).
type Pair = readonly [string, string];
const pick = (lang: Lang, p: Pair): string => p[lang === "hi" ? 1 : 0];

const C = {
  meritTitle: ["Merit Lists", "मेरिट सूचियाँ"],
  meritShort: ["Merit", "मेरिट"],
  meritWaiting: ["Merit Lists, {n} waiting", "मेरिट सूचियाँ, {n} बाकी"],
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
  key: ["Taken: seats held by an offer or confirmed. Left: all the others.", "भरी: प्रस्ताव से रोकी गई या पक्की हुई सीटें। खाली: बाकी सभी।"],
  keyList: ["Publishing a merit list does not by itself take a seat.", "मेरिट सूची जारी करने से ही कोई सीट भरी नहीं होती।"],
  figures: ["In brief", "संक्षेप में"],
  totalSeats: ["Seats in all", "कुल सीटें"],
  takenFigure: ["Seats taken", "भरी सीटें"],
  percentTaken: ["Percent taken", "भरी सीटों का प्रतिशत"],
  openPairs: ["Categories with seats left, 5 days or fewer to the closing date", "खाली सीटों वाली श्रेणियाँ, जिनकी आख़िरी तारीख़ में 5 दिन या कम बचे हैं"],
  slideHint: ["Slide the table sideways for the other categories and all seats.", "बाकी श्रेणियाँ और कुल सीटें देखने के लिए तालिका को बगल में खिसकाएँ।"],
  shadedKey: ["A shaded category has no seats left.", "रंगी हुई श्रेणी में कोई सीट खाली नहीं है।"],
  openKey: ["Open a programme to see or change its seats and rules.", "किसी कार्यक्रम की सीटें और नियम देखने या बदलने के लिए उसे खोलें।"],
  quotaTab: ["{quota} quota, {n}", "{quota} कोटा, {n}"],

  back: ["All programmes", "सभी कार्यक्रम"],
  seats: ["Seats", "सीटें"],
  quotas: ["Quota", "कोटा"],
  saveSeats: ["Save the seats", "सीटें सहेजें"],
  h_none: ["Ordinary seats", "साधारण सीटें"],
  h_pwd: ["Disability", "दिव्यांग"],
  h_women: ["Women", "महिलाएँ"],
  h_defence: ["Defence", "रक्षा"],
  takenLeft: ["{taken} taken, {left} left", "{taken} भरी, {left} खाली"],
  takenHeldLeft: ["{taken} taken, {held} of them held by an offer, {left} left", "{taken} भरी, इनमें से {held} प्रस्ताव से रोकी गई, {left} खाली"],
  seatsSaved: ["Seats saved.", "सीटें सहेज ली गईं।"],
  seatsBadInput: ["Use whole numbers from 0 to 10,000. Nothing was changed.", "0 से 10,000 तक की पूरी संख्या लिखें। कुछ नहीं बदला।"],
  belowFilled: ["Fewer than the seats taken and those promised on a published list. Merit Lists shows how many are promised. Nothing was changed.", "भरी हुई और जारी सूची में तय की गई सीटों से कम नहीं कर सकते। कितनी तय हैं, यह मेरिट सूचियाँ पेज पर देखें। कुछ नहीं बदला।"],
  belowFilledSetup: [
    "A list for these seats is published or a seat has been offered, so you can add seats here but not take any away. Ask the director.",
    "इन सीटों की सूची जारी हो चुकी है या किसी सीट का प्रस्ताव दिया जा चुका है, इसलिए यहाँ आप सीटें बढ़ा सकते हैं, घटा नहीं सकते। निदेशक से कहें।",
  ],

  rules: ["Rules", "नियम"],
  ruleVersion: ["Version {n}, saved by {name} on {when}", "संस्करण {n}, {name} ने {when} को सहेजा"],
  noRules: ["No rules yet.", "अभी कोई नियम नहीं है।"],
  changeRules: ["Change the rules", "नियम बदलें"],
  setRules: ["Set the rules", "नियम तय करें"],
  weights: ["Weights", "भार"],
  weightsSum: ["They must add up to 100.", "इनका कुल 100 होना चाहिए।"],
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
  nothing: ["Not used", "चुना नहीं"],
  conversions: ["Seats nobody takes", "जो सीटें कोई न ले"],
  oneRow: ["One row for each category. To go on to a third, add a row for the second (ST to SC, then SC to General).", "हर श्रेणी के लिए एक पंक्ति। तीसरी श्रेणी तक ले जाने के लिए दूसरी श्रेणी की अलग पंक्ति जोड़ें (एसटी से एससी, फिर एससी से सामान्य)।"],
  from: ["From", "कहाँ से"],
  to: ["Go to", "कहाँ जाएँ"],
  toSame: ["Ordinary seats, same category", "साधारण सीटें, वही श्रेणी"],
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
  p_conversions: ["Give both sides of a row, use a category on one row only, send a category to another category, and send disability, women and defence seats to the same category.", "पंक्ति के दोनों बॉक्स भरें, हर श्रेणी को एक ही पंक्ति में रखें, श्रेणी की सीटें दूसरी श्रेणी को दें, और दिव्यांग, महिला और रक्षा की सीटें उसी श्रेणी को दें।"],
  earlier: ["Earlier versions", "पुराने संस्करण"],
  failed: ["That did not work. Try again.", "यह नहीं हो पाया। फिर कोशिश करें।"],
  refused: ["You cannot change this.", "आप इसे नहीं बदल सकते।"],
  noPage: ["You cannot open this programme's seats and rules.", "आप इस कार्यक्रम की सीटें और नियम नहीं खोल सकते।"],

  entranceScores: ["Entrance scores", "प्रवेश परीक्षा के स्कोर"],
  mlNoAccess: ["You cannot open the merit lists.", "आप मेरिट सूचियाँ नहीं खोल सकते।"],
  mlNoPage: ["You cannot open this merit list.", "आप यह मेरिट सूची नहीं खोल सकते।"],
  mlUnfinished: ["Finish the authenticator step to open the merit lists.", "मेरिट सूचियाँ खोलने के लिए ऑथेंटिकेटर सेट करें।"],
  mlEmpty: ["No programme has seats or applicants yet.", "अभी किसी कार्यक्रम में सीटें या आवेदक नहीं हैं।"],
  mlAll: ["All merit lists", "सभी मेरिट सूचियाँ"],
  mDraft: ["Draft", "मसौदा"],
  mPublished: ["Published", "जारी"],
  stNoRules: ["No rules yet", "अभी कोई नियम नहीं"],
  stDraft: ["Draft of {n}, not published yet", "{n} का मसौदा, अभी जारी नहीं"],
  stPublished: ["Published, {given} seats promised, {waiting} waiting", "जारी, {given} सीटें तय, {waiting} प्रतीक्षा में"],
  mlQuiet: ["{seats} seats, {ready} ready, {checking} with documents still being checked", "{seats} सीटें, {ready} तैयार, {checking} के दस्तावेज़ अभी जाँच में"],

  noListYet: ["No list yet.", "अभी कोई सूची नहीं है।"],
  readyNow: ["{n} ready to be ranked, {checking} with documents still being checked.", "{n} क्रम के लिए तैयार, {checking} के दस्तावेज़ अभी जाँच में।"],
  draftBy: ["Draft made {when} by {name}.", "मसौदा {name} ने {when} को बनाया।"],
  publishedBy: ["Published {when} by {name}.", "{name} ने {when} को जारी किया।"],
  waitsDirector: ["The director publishes it.", "इसे निदेशक जारी करेंगे।"],
  makeDraft: ["Make the draft list", "मसौदा सूची बनाएँ"],
  makeAgain: ["Make it again", "दोबारा बनाएँ"],
  publish: ["Publish", "जारी करें"],
  stale_rules: ["The rules were changed after this draft was made. It must be made again.", "मसौदा बनने के बाद नियम बदले गए हैं। इसे दोबारा बनाना होगा।"],
  stale_seats: ["The seats were changed after this draft was made. It must be made again.", "मसौदा बनने के बाद सीटें बदली गई हैं। इसे दोबारा बनाना होगा।"],
  stale_people: ["The people who belong on this list have changed since the draft was made. It must be made again.", "मसौदा बनने के बाद इस सूची के लोग बदल गए हैं। इसे दोबारा बनाना होगा।"],
  stale_facts: ["Somebody's marks or certificates changed after this draft was made. It must be made again.", "मसौदा बनने के बाद किसी के अंक या प्रमाणपत्र बदले हैं। इसे दोबारा बनाना होगा।"],
  stale_unranked: ["Nobody on this draft could be ranked. The list says why for each person. Put that right, then make it again.", "इस मसौदे में किसी को क्रम नहीं दिया जा सका। सूची हर व्यक्ति के लिए कारण बताती है। उसे ठीक करें, फिर दोबारा बनाएँ।"],
  newSince: ["Became ready after this draft was made, and not on it: {n}.", "मसौदा बनने के बाद तैयार हुए और इसमें नहीं: {n}।"],
  officerRemakes: ["The merit officer has to make it again.", "मेरिट अधिकारी को इसे दोबारा बनाना होगा।"],
  ownDraft: ["You made this draft, so another director has to publish it.", "यह मसौदा आपने बनाया है, इसलिए इसे किसी दूसरे निदेशक को जारी करना होगा।"],
  needRules: ["Set them on the Seat Matrix page of this programme.", "इन्हें इस कार्यक्रम के सीट तालिका पेज पर तय करें।"],
  toSetup: ["Seats and rules", "सीटें और नियम"],
  confirmTitle: ["Publish this list?", "यह सूची जारी करें?"],
  confirmOn: ["People ranked on it: {n}. Seats it promises: {seats}.", "क्रम में लोग: {n}। इससे तय होने वाली सीटें: {seats}।"],
  confirmChecking: ["Not on it because their documents are still being checked: {n}.", "दस्तावेज़ अभी जाँच में हैं, इसलिए इसमें नहीं: {n}।"],
  confirmLeft: ["Not ranked: {n}. The list says why.", "क्रम नहीं मिला: {n}। सूची में कारण लिखा है।"],
  confirmForGood: ["It cannot be taken back.", "जारी करने के बाद इसे वापस नहीं लिया जा सकता।"],
  confirmQuiet: ["Applicants are not told by this.", "इससे आवेदकों को कोई सूचना नहीं जाती।"],
  publishNow: ["Publish the list", "सूची जारी करें"],
  notNow: ["Not now", "अभी नहीं"],
  done_draft: ["The draft list is made.", "मसौदा सूची बन गई।"],
  done_published: ["The list is published.", "सूची जारी हो गई।"],
  e_changed: ["Something changed while this was being done. Read the page, then press again.", "इसी बीच कुछ बदल गया। पेज पढ़ें, फिर दोबारा दबाएँ।"],
  e_stale: ["This draft is no longer true. It must be made again.", "यह मसौदा अब सही नहीं है। इसे दोबारा बनाना होगा।"],
  e_already: ["This list is already published.", "यह सूची पहले ही जारी हो चुकी है।"],
  e_published: ["This list is published, so no new draft can be made.", "यह सूची जारी हो चुकी है, इसलिए नया मसौदा नहीं बन सकता।"],
  e_no_draft: ["There is no draft to publish.", "जारी करने के लिए कोई मसौदा नहीं है।"],
  e_empty: ["Nobody is ready to be ranked yet.", "अभी क्रम के लिए कोई तैयार नहीं है।"],
  e_no_rules: ["There are no rules yet. Nothing was made.", "अभी कोई नियम नहीं है। कुछ नहीं बना।"],
  e_no_seats: ["No seats are set yet. Nothing was made.", "अभी कोई सीट तय नहीं है। कुछ नहीं बना।"],
  e_no_access: ["You cannot do this.", "आप यह नहीं कर सकते।"],
  listRules: ["Rules of this list", "इस सूची के नियम"],
  listVersion: ["Version {n}", "संस्करण {n}"],
  viewsLabel: ["Parts of the list", "सूची के हिस्से"],
  viewAll: ["Everyone, {n}", "सभी, {n}"],
  viewCat: ["{cat} seats: {given} of {n} on this list", "{cat} सीटें: इस सूची में {n} में से {given}"],
  catSeats: ["{cat} seats: {n}", "{cat} सीटें: {n}"],
  viewWaiting: ["Waiting, {n}", "प्रतीक्षा में, {n}"],
  viewLeft: ["Not ranked, {n}", "क्रम नहीं मिला, {n}"],
  theList: ["The list", "सूची"],
  nobody: ["Nobody here.", "यहाँ कोई नहीं है।"],
  rankHeading: ["Rank and score", "क्रम और स्कोर"],
  catRank: ["{cat} rank {n}", "{cat} क्रम {n}"],
  seatOf: ["{cat} seat", "{cat} सीट"],
  seat_women: [" for women", ", महिलाओं के लिए"],
  seat_pwd: [" for disability", ", दिव्यांगता के लिए"],
  seat_defence: [" for defence", ", रक्षा के लिए"],
  movedSeat: ["{seat}, moved under the rules because nobody of {cat} was waiting", "{seat}, नियम से यहाँ आई क्योंकि {cat} का कोई इंतज़ार में नहीं था"],
  waitingWord: ["waiting", "प्रतीक्षा में"],
  catOnly: ["{cat} category", "{cat} श्रेणी"],
  mk_score: ["Score {v}", "स्कोर {v}"],
  mk_class_10: ["Class 10: {v}", "कक्षा 10: {v}"],
  mk_class_12: ["Class 12: {v}", "कक्षा 12: {v}"],
  mk_degree: ["degree: {v}", "डिग्री: {v}"],
  mk_entrance: ["entrance: {v}", "प्रवेश परीक्षा: {v}"],
  sameAs: ["Same score as rank {n}. {rule} decided the order.", "क्रम {n} के बराबर स्कोर। क्रम {rule} के आधार पर तय हुआ।"],
  by_class_10: ["Class 10 marks", "कक्षा 10 के अंक"],
  by_class_12: ["Class 12 marks", "कक्षा 12 के अंक"],
  by_degree: ["degree marks", "डिग्री के अंक"],
  by_entrance: ["entrance score", "प्रवेश परीक्षा के स्कोर"],
  by_older: ["date of birth", "जन्म तिथि"],
  by_applied_first: ["when they applied", "आवेदन के समय"],
  by_application_number: ["application number", "आवेदन नंबर"],
  said: ["Says {cat}, certificate not verified, so counted as General", "{cat} बताया है, प्रमाणपत्र सत्यापित नहीं है, इसलिए सामान्य में गिना गया"],
  lo_no_class_10: ["Not ranked: no Class 10 marks", "क्रम नहीं: कक्षा 10 के अंक नहीं हैं"],
  lo_no_class_12: ["Not ranked: no Class 12 marks", "क्रम नहीं: कक्षा 12 के अंक नहीं हैं"],
  lo_no_degree: ["Not ranked: no degree marks", "क्रम नहीं: डिग्री के अंक नहीं हैं"],
  lo_no_entrance: ["Not ranked: no entrance score", "क्रम नहीं: प्रवेश परीक्षा का स्कोर नहीं है"],
  lo_entrance_above_max: ["Not ranked: the entrance score is above the highest possible", "क्रम नहीं: प्रवेश परीक्षा का स्कोर अधिकतम अंक से ज़्यादा है"],
  pageOf: ["Page {n} of {m}", "पेज {n}, कुल {m}"],
  earlierRanks: ["Earlier ranks", "पहले के क्रम"],
  laterRanks: ["Later ranks", "आगे के क्रम"],

  onlyOfficer: ["Only the merit officer brings in scores.", "स्कोर सिर्फ़ मेरिट अधिकारी ला सकते हैं।"],
  programmesLabel: ["Programmes", "कार्यक्रम"],
  scoresName: ["What the scores are", "ये किस परीक्षा के स्कोर हैं"],
  scoresNameHint: ["For example CUET UG 2027", "जैसे CUET UG 2027"],
  scoresFile: ["The file (CSV)", "फ़ाइल (CSV)"],
  checksumLabel: ["SHA-256 checksum of the file", "फ़ाइल का SHA-256 चेकसम"],
  checksumHint: [
    "The exam board may give it. If not: on Windows, open PowerShell and type Get-FileHash and the file name. On a Mac, open Terminal and type shasum -a 256 and the file name.",
    "परीक्षा बोर्ड इसे दे सकता है। नहीं तो: Windows पर PowerShell खोलकर Get-FileHash और फ़ाइल का नाम लिखें। Mac पर Terminal खोलकर shasum -a 256 और फ़ाइल का नाम लिखें।",
  ],
  headingsTitle: ["The file's headings", "फ़ाइल के कॉलम के नाम"],
  headingsHint: ["Usual names are found by themselves.", "आम नाम अपने आप पहचान लिए जाते हैं।"],
  numberHeading: ["Heading of the person's number", "व्यक्ति के नंबर वाले कॉलम का नाम"],
  scoreHeading: ["Heading of the score", "स्कोर वाले कॉलम का नाम"],
  bringScores: ["Bring in the scores", "स्कोर लाएँ"],
  x_no_programme: ["Choose at least one programme.", "कम से कम एक कार्यक्रम चुनें।"],
  x_no_label: ["Write what the scores are, in up to 80 letters.", "लिखें कि ये किस परीक्षा के स्कोर हैं, 80 अक्षरों तक।"],
  x_no_file: ["Choose the file.", "फ़ाइल चुनें।"],
  x_checksum_missing: ["Give the checksum of the file.", "फ़ाइल का चेकसम लिखें।"],
  x_checksum_bad: ["A checksum is 64 letters and digits.", "चेकसम में 64 अक्षर और अंक होते हैं।"],
  x_checksum: ["This file is not the one the checksum was made from. Nothing was read. Download the file again, then try.", "यह वह फ़ाइल नहीं है जिसका चेकसम दिया गया है। कुछ नहीं पढ़ा गया। फ़ाइल दोबारा डाउनलोड करके फिर कोशिश करें।"],
  x_empty: ["The file has no rows.", "फ़ाइल में कोई पंक्ति नहीं है।"],
  x_unreadable: ["The file could not be read. Save it as CSV and try again.", "फ़ाइल पढ़ी नहीं जा सकी। इसे CSV में सहेजकर फिर कोशिश करें।"],
  x_too_large: ["The file is larger than 5 MB.", "फ़ाइल 5 MB से बड़ी है।"],
  x_too_many_rows: ["The file has more than 20,000 rows.", "फ़ाइल में 20,000 से ज़्यादा पंक्तियाँ हैं।"],
  x_not_csv: ["This is a spreadsheet file. Save it as CSV first.", "यह स्प्रेडशीट फ़ाइल है। पहले इसे CSV में सहेजें।"],
  x_number_column: ["No column, or more than one, looks like the person's number. Write its heading below.", "व्यक्ति के नंबर वाला कॉलम नहीं मिला, या एक से ज़्यादा मिले। नीचे उसका नाम लिखें।"],
  x_score_column: ["No column, or more than one, looks like the score. Write its heading below.", "स्कोर वाला कॉलम नहीं मिला, या एक से ज़्यादा मिले। नीचे उसका नाम लिखें।"],
  x_nothing_matched: ["No row matched an applicant of these programmes. Nothing was stored.", "कोई पंक्ति इन कार्यक्रमों के किसी आवेदक से नहीं मिली। कुछ नहीं सहेजा गया।"],
  x_bad_input: ["The form did not arrive whole. Nothing was stored.", "फ़ॉर्म पूरा नहीं पहुँचा। कुछ नहीं सहेजा गया।"],
  x_no_access: ["You cannot bring in scores for these programmes.", "आप इन कार्यक्रमों के स्कोर नहीं ला सकते।"],
  scoresRefused: ["The scores were not brought in. See the note in red below, then write the exam name and choose the file again.", "स्कोर नहीं लाए गए। नीचे लाल रंग में लिखी बात देखें, फिर परीक्षा का नाम लिखें और फ़ाइल दोबारा चुनें।"],
  imported: ["{matched} of {rows} rows matched and were stored.", "{rows} में से {matched} पंक्तियाँ मिलीं और सहेजी गईं।"],
  importedDraft: ["A draft merit list made before this must be made again.", "इससे पहले बना मेरिट सूची का मसौदा दोबारा बनाना होगा।"],
  notStoredOne: ["Not stored: 1 row. Row 1 is the headings.", "नहीं सहेजी गई: 1 पंक्ति। पंक्ति 1 में कॉलम के नाम हैं।"],
  notStored: ["Not stored: {n} rows. Row 1 is the headings.", "नहीं सहेजी गईं: {n} पंक्तियाँ। पंक्ति 1 में कॉलम के नाम हैं।"],
  r_not_found: ["No applicant has this number", "इस नंबर का कोई आवेदक नहीं"],
  r_no_score: ["No score, or not a number", "स्कोर नहीं है, या संख्या नहीं है"],
  r_twice: ["The same person on two rows", "एक ही व्यक्ति दो पंक्तियों में"],
  r_ambiguous: ["Two applicants wrote this roll number", "यह रोल नंबर दो आवेदकों ने लिखा है"],
  oneRowLeft: ["{reason}: row {rows}.", "{reason}: पंक्ति {rows}।"],
  rowsLeft: ["{reason}: rows {rows}.", "{reason}: पंक्तियाँ {rows}।"],
  rowsMore: [" and {n} more", " और {n} अन्य"],
  importsSoFar: ["Imports so far", "अब तक लाए गए स्कोर"],
  noImports: ["No scores have been brought in for this intake.", "इस सत्र के लिए अभी कोई स्कोर नहीं लाया गया है।"],
  importMatched: ["{matched} of {rows} rows matched", "{rows} में से {matched} पंक्तियाँ मिलीं"],
  importFrom: ["Score from the heading {heading}", "स्कोर {heading} कॉलम से"],
  importSum: ["Checksum starts {sum}", "चेकसम {sum} से शुरू"],
} as const satisfies Record<string, Pair>;

export type MeritKey = keyof typeof C;
export const merit = (lang: Lang) => (key: MeritKey): string => pick(lang, C[key]);
export const mfill = (text: string, values: Record<string, string | number>): string => text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));

const CATEGORY: Record<Category, Pair> = { gen: ["General", "सामान्य"], ews: ["EWS", "ईडब्ल्यूएस"], obc_ncl: ["OBC", "ओबीसी"], sc: ["SC", "एससी"], st: ["ST", "एसटी"] };
export const categoryShort = (lang: Lang, c: Category): string => pick(lang, CATEGORY[c]);
/** A quota on a programme's page: its name and the seats saved in it. */
export const quotaTab = (lang: Lang, quota: Quota, seats: number): string => mfill(pick(lang, C.quotaTab), { quota: quotaName(lang, quota), n: fmtCount(seats) });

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
const SAID: Record<Category, Pair> = { gen: CATEGORY.gen, ews: CATEGORY.ews, obc_ncl: ["OBC-NCL", "ओबीसी-एनसीएल"], sc: CATEGORY.sc, st: CATEGORY.st };
/** A category as the applicant wrote it, in full where the short name is not enough. */
export const categorySaid = (lang: Lang, c: Category): string => pick(lang, SAID[c]);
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
