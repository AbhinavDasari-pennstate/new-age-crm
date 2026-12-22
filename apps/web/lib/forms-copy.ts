import type { FieldType } from "@newage/core/forms";
import type { Lang } from "./messages";

// Every sentence of the application form builder, in English and Hindi. A code in the address picks a sentence; nothing a
// crafted link carries is ever shown. The Hindi wants a native reader before a college sees it (plan/followups.md).
type Pair = readonly [string, string];

const C = {
  navForms: ["Application forms", "आवेदन फ़ॉर्म"],
  formTitle: ["Application form", "आवेदन फ़ॉर्म"],
  listSub: ["One form for each programme. Applicants fill in the published version.", "हर कार्यक्रम का एक फ़ॉर्म। आवेदक प्रकाशित संस्करण भरते हैं।"],
  noProgrammes: ["No programme yet.", "अभी कोई कार्यक्रम नहीं है।"],
  addProgramme: ["Add a programme in Setup", "सेटअप में कार्यक्रम जोड़ें"],
  openForm: ["Open the form", "फ़ॉर्म खोलें"],
  closed: ["Applications are closed: no intake is open today.", "आवेदन बंद हैं: आज कोई सत्र खुला नहीं है।"],
  closedLink: ["Set the intake dates", "सत्र की तिथियाँ भरें"],
  allForms: ["All application forms", "सभी आवेदन फ़ॉर्म"],

  stNone: ["No form yet", "अभी कोई फ़ॉर्म नहीं"],
  stDraft: ["Draft, not published", "मसौदा, प्रकाशित नहीं"],
  stPublished: ["Version {n}, published {date}", "संस्करण {n}, {date} को प्रकाशित"],
  stChanged: ["Version {n} published, with changes not published yet", "संस्करण {n} प्रकाशित है, आगे के बदलाव अभी प्रकाशित नहीं हुए"],

  notYours: ["Your roles do not include this page.", "आपकी भूमिकाओं में यह पेज शामिल नहीं है।"],
  unfinished: ["Your authenticator step is not finished. Forms open once it is.", "आपका ऑथेंटिकेटर सेट नहीं हुआ है। होने पर ही फ़ॉर्म खुलेंगे।"],
  mfaLink: ["Go to the authenticator step", "ऑथेंटिकेटर के चरण पर जाएँ"],

  publish: ["Publish", "प्रकाशित करें"],
  publishNote: ["Applicants see it as soon as you publish. Drafts already started follow the new version.", "प्रकाशित करते ही आवेदकों को दिखेगा। पहले से शुरू किए गए आवेदन भी नए संस्करण के अनुसार चलेंगे।"],
  noSections: ["No sections yet. A form is made of sections, for example About the student.", "अभी कोई भाग नहीं। फ़ॉर्म भागों से बनता है, जैसे विद्यार्थी के बारे में।"],
  noFields: ["No questions yet.", "अभी कोई प्रश्न नहीं।"],

  edit: ["Edit", "बदलें"],
  rename: ["Rename", "नाम बदलें"],
  up: ["Move up", "ऊपर ले जाएँ"],
  down: ["Move down", "नीचे ले जाएँ"],
  remove: ["Remove", "हटाएँ"],
  addFields: ["Add fields", "तैयार प्रश्न जोड़ें"],
  addOwn: ["Add your own question", "अपना प्रश्न जोड़ें"],
  addSection: ["Add a section", "भाग जोड़ें"],
  renameSection: ["Rename the section", "भाग का नाम बदलें"],
  removeSection: ["Remove the section", "भाग हटाएँ"],
  removeSectionNote: ["Every question in it is removed too. This cannot be undone.", "इसके सभी प्रश्न भी हट जाएँगे। इसे वापस नहीं लाया जा सकता।"],
  editField: ["Edit the question", "प्रश्न बदलें"],
  add: ["Add", "जोड़ें"],
  save: ["Save", "सहेजें"],
  cancel: ["Cancel", "रद्द करें"],
  allAdded: ["Every ready field is already in this form.", "सभी तैयार प्रश्न इस फ़ॉर्म में पहले से हैं।"],

  titleEn: ["Section title in English", "भाग का शीर्षक, अंग्रेज़ी में"],
  titleHi: ["Section title in Hindi", "भाग का शीर्षक, हिन्दी में"],
  labelEn: ["Question in English", "प्रश्न, अंग्रेज़ी में"],
  labelHi: ["Question in Hindi", "प्रश्न, हिन्दी में"],
  helpEn: ["Help under the question, in English", "प्रश्न के नीचे की मदद, अंग्रेज़ी में"],
  helpHi: ["Help under the question, in Hindi", "प्रश्न के नीचे की मदद, हिन्दी में"],
  helpHint: ["Optional. Fill both, or leave both empty.", "वैकल्पिक। दोनों भरें, या दोनों खाली छोड़ें।"],
  required: ["Must be answered", "उत्तर देना ज़रूरी"],
  apaarNote: ["Optional: a student may not have an APAAR ID yet.", "वैकल्पिक: हो सकता है विद्यार्थी की अपार आईडी अभी न बनी हो।"],
  showIf: ["Show this field", "यह प्रश्न कब दिखे"],
  always: ["Always", "हमेशा"],
  when: ["When {label} is {option}", "जब {label} का उत्तर {option} हो"],
  shownWhen: ["shown when {label} is {option}", "तभी दिखता है जब {label} का उत्तर {option} हो"],
  mustAnswer: ["must be answered", "उत्तर ज़रूरी"],
  type: ["Type of answer", "उत्तर का प्रकार"],
  typeChoose: ["Choose one", "एक चुनें"],
  typeFixed: ["Type of answer: {type}. It stays as it is once a version is published.", "उत्तर का प्रकार: {type}। कोई संस्करण प्रकाशित होने के बाद यह नहीं बदलता।"],
  options: ["Options, for a choice", "विकल्प, चुनने वाले प्रश्न के लिए"],
  optionsHint: ["One per line: English | Hindi", "हर पंक्ति में एक: अंग्रेज़ी | हिन्दी"],

  t_text: ["Text", "छोटा उत्तर"],
  t_long_text: ["Long text", "लंबा उत्तर"],
  t_number: ["Number", "संख्या"],
  t_percent: ["Percentage", "प्रतिशत"],
  t_year: ["Year", "वर्ष"],
  t_date: ["Date", "तारीख"],
  t_choice: ["Choice", "विकल्पों में से एक"],
  t_yesno: ["Yes or no", "हाँ या नहीं"],
  t_state: ["State", "राज्य"],
  t_subjects: ["Subjects and marks", "विषय और अंक"],
  t_amount: ["Amount in rupees", "रुपयों में राशि"],
  t_phone: ["Phone number", "फ़ोन नंबर"],
  t_email: ["Email address", "ईमेल पता"],
  t_apaar: ["APAAR ID", "अपार आईडी"],

  done_saved: ["Saved. Applicants see it once you publish.", "सहेजा गया। प्रकाशित करने पर आवेदकों को दिखेगा।"],
  done_published: ["Published. Applicants see this version now.", "प्रकाशित हो गया। आवेदकों को अब यही संस्करण दिखता है।"],
  notSaved: ["Not saved. See the message in the open box.", "सहेजा नहीं गया। खुले हुए हिस्से में संदेश देखें।"],

  e_changed: ["Someone else changed the form, so your change was not saved. This is how it stands now.", "किसी और ने फ़ॉर्म बदल दिया, इसलिए आपका बदलाव सहेजा नहीं गया। फ़ॉर्म अब ऐसा है।"],
  e_missing_title: ["Write the title in both languages.", "शीर्षक दोनों भाषाओं में लिखें।"],
  e_missing_label: ["Write the question in both languages.", "प्रश्न दोनों भाषाओं में लिखें।"],
  e_missing_help: ["Write the help in both languages, or leave both empty.", "मदद दोनों भाषाओं में लिखें, या दोनों खाली छोड़ें।"],
  e_too_long: ["Too long. A title, question or option takes 200 characters, help takes 500.", "बहुत लंबा है। शीर्षक, प्रश्न या विकल्प में 200 अक्षर, मदद में 500।"],
  e_bad_type: ["Choose the type of answer.", "उत्तर का प्रकार चुनें।"],
  e_bad_options: ["Write one option per line as English | Hindi, each one once.", "हर पंक्ति में एक विकल्प लिखें, अंग्रेज़ी | हिन्दी, और हर विकल्प एक ही बार।"],
  e_bad_condition: ["Choose an earlier answer under Show this field.", "यह प्रश्न कब दिखे में कोई पहले वाला उत्तर चुनें।"],
  e_in_use: ["Nothing was changed. A question that is shown only for a certain answer would stop working. Look for “shown when” under the questions and change that first.", "कुछ नहीं बदला। इस बदलाव से वह प्रश्न काम नहीं करता जो किसी खास उत्तर पर ही दिखता है। जिस प्रश्न के नीचे “तभी दिखता है जब” लिखा है, पहले उसे बदलें।"],
  e_too_many_sections: ["A form takes 20 sections.", "एक फ़ॉर्म में 20 भाग तक।"],
  e_too_many_fields: ["A section takes 40 questions.", "एक भाग में 40 प्रश्न तक।"],
  e_form_full: ["A form takes 150 questions.", "एक फ़ॉर्म में 150 प्रश्न तक।"],
  e_too_many_options: ["A choice takes 30 options.", "एक प्रश्न में 30 विकल्प तक।"],
  e_too_many: ["Over a limit: 20 sections, 40 questions in a section, 150 in all, 30 options.", "सीमा पार: 20 भाग, एक भाग में 40 प्रश्न, कुल 150, 30 विकल्प।"],
  e_no_fields: ["Tick at least one field.", "कम से कम एक प्रश्न चुनें।"],
  e_duplicate_field: ["That question is already in the form.", "यह प्रश्न फ़ॉर्म में पहले से है।"],
  e_not_found: ["That is no longer in the form.", "यह अब फ़ॉर्म में नहीं है।"],
  e_apaar_required: ["APAAR ID cannot be compulsory.", "अपार आईडी ज़रूरी नहीं की जा सकती।"],
  e_empty_section: ["Give every section at least one question before you publish.", "प्रकाशित करने से पहले हर भाग में कम से कम एक प्रश्न रखें।"],
  e_use_own_field: ["Category, disability, income and religion have ready fields. Use Add fields instead of asking your own question.", "श्रेणी, दिव्यांगता, आय और धर्म के तैयार प्रश्न हैं। अपना प्रश्न पूछने के बजाय तैयार प्रश्न जोड़ें।"],
  e_asks_aadhaar: ["A form may not ask for an Aadhaar number. Take Aadhaar out of the words.", "फ़ॉर्म में आधार संख्या नहीं माँगी जा सकती। शब्दों से आधार हटाएँ।"],
  e_mfa_required: ["Finish your authenticator step first.", "पहले अपना ऑथेंटिकेटर सेट करें।"],
  e_not_permitted: ["You cannot do that. Ask an administrator.", "आप यह नहीं कर सकते। किसी एडमिन से कहें।"],
  e_bad_input: ["Check the form and try again.", "फ़ॉर्म जाँचकर दोबारा कोशिश करें।"],
  e_failed: ["That did not save. Try again in a few minutes.", "यह सहेजा नहीं गया। कुछ मिनट बाद दोबारा कोशिश करें।"],
} as const satisfies Record<string, Pair>;

export type FormsKey = keyof typeof C;
export const ftext = (lang: Lang, key: FormsKey): string => C[key][lang === "hi" ? 1 : 0];
export const typeName = (lang: Lang, type: FieldType): string => ftext(lang, `t_${type}`);

const ERROR_ALIASES: Record<string, FormsKey> = { forbidden: "e_not_permitted", unknown_field: "e_not_found" };
/** The sentence for an ?error= code. An unknown code reads as a plain failure. */
export const errorText = (code: string, lang: Lang): string => {
  const key = `e_${code}` as FormsKey;
  return ftext(lang, ERROR_ALIASES[code] ?? (Object.hasOwn(C, key) ? key : "e_failed"));
};
