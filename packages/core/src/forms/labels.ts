// The words a fixed field starts with when a college adds it to a form, in both languages, the group it is offered in and
// the names of its options. The college may change a field's label and help; the key, type and options stay the list's
// (lists.ts). The Hindi wants a native reader before a college sees it (plan/followups.md).
import type { Words } from "./lists";

const w = (en: string, hi: string): Words => ({ en, hi });
type Start = { label: Words; help?: Words };
const f = (en: string, hi: string, help?: Words): Start => (help ? { label: w(en, hi), help } : { label: w(en, hi) });

// A parent, mother or guardian is asked the same five things.
const family = (prefix: string, en: string, hi: string): Record<string, Start> => ({
  [`${prefix}_name`]: f(`${en} name`, `${hi} का नाम`),
  [`${prefix}_occupation`]: f(`${en} occupation`, `${hi} का पेशा`),
  [`${prefix}_phone`]: f(`${en} phone`, `${hi} का फ़ोन`),
  [`${prefix}_email`]: f(`${en} email`, `${hi} का ईमेल`),
  [`${prefix}_income`]: f(`${en} income a year`, `${hi} की सालाना आय`, w("In rupees.", "रुपयों में।")),
});
const school = (prefix: string, en: string, hi: string): Record<string, Start> => ({
  [`${prefix}_board`]: f(`${en} board`, `${hi} का बोर्ड`),
  [`${prefix}_school`]: f(`${en} school`, `${hi} का स्कूल`),
  [`${prefix}_year`]: f(`${en} year of passing`, `${hi} उत्तीर्ण होने का वर्ष`),
  [`${prefix}_percentage`]: f(`${en} percentage`, `${hi} का प्रतिशत`),
  [`${prefix}_subjects`]: f(`${en} subjects and marks`, `${hi} के विषय और अंक`),
});

export const FIELD_WORDS: Record<string, Start> = {
  legal_name: f("Full name as on your certificates", "प्रमाणपत्रों के अनुसार पूरा नाम"),
  gender: f("Gender", "लिंग"),
  nationality: f("Nationality", "राष्ट्रीयता"),
  domicile_state: f("State of domicile", "मूल निवास का राज्य"),
  quota: f("Quota", "कोटा"),
  category: f("Category", "श्रेणी"),
  category_certificate_no: f("Category certificate number", "श्रेणी प्रमाणपत्र संख्या"),
  accessibility_support: f("Do you need accessibility support?", "क्या आपको सुगम्यता सहायता चाहिए?"),
  pwd_type: f("Type of disability", "दिव्यांगता का प्रकार"),
  pwd_percentage: f("Percentage of disability", "दिव्यांगता का प्रतिशत", w("As on the disability certificate.", "दिव्यांगता प्रमाणपत्र के अनुसार।")),
  minority_status: f("Minority community", "अल्पसंख्यक समुदाय", w("Only if you belong to a minority community.", "सिर्फ़ तभी जब आप किसी अल्पसंख्यक समुदाय से हों।")),
  religion: f("Religion", "धर्म"),
  family_income: f("Family income a year", "परिवार की सालाना आय", w("From everyone in the family, in rupees.", "परिवार के सभी लोगों की, रुपयों में।")),
  passport_no: f("Passport number", "पासपोर्ट संख्या"),
  apaar_id: f("APAAR ID", "अपार (APAAR) आईडी", w("Your academic account ID, if you have one.", "आपकी शैक्षणिक खाता आईडी, अगर है।")),
  ...family("father", "Father's", "पिता"),
  ...family("mother", "Mother's", "माता"),
  ...family("guardian", "Guardian's", "अभिभावक"),
  ...school("class10", "Class 10", "कक्षा 10"),
  ...school("class12", "Class 12", "कक्षा 12"),
  degree_name: f("Degree", "डिग्री का नाम"),
  degree_university: f("University of the degree", "डिग्री का विश्वविद्यालय"),
  degree_college: f("College of the degree", "डिग्री का कॉलेज"),
  degree_year: f("Year the degree was completed", "डिग्री पूरी होने का वर्ष"),
  degree_percentage: f("Degree percentage", "डिग्री का प्रतिशत"),
  test_name: f("Entrance test", "प्रवेश परीक्षा का नाम"),
  test_year: f("Year of the entrance test", "प्रवेश परीक्षा का वर्ष"),
  test_roll_number: f("Entrance test roll number", "प्रवेश परीक्षा का रोल नंबर"),
  test_score: f("Entrance test score", "प्रवेश परीक्षा के अंक"),
};

const family5 = (prefix: string): string[] => ["name", "occupation", "phone", "email", "income"].map((s) => `${prefix}_${s}`);
const school5 = (prefix: string): string[] => ["board", "school", "year", "percentage", "subjects"].map((s) => `${prefix}_${s}`);

export const FIELD_GROUPS: readonly { id: string; title: Words; keys: readonly string[] }[] = [
  { id: "student", title: w("About the student", "विद्यार्थी के बारे में"), keys: ["legal_name", "gender", "nationality", "domicile_state", "quota", "passport_no", "apaar_id"] },
  { id: "support", title: w("Category and support", "श्रेणी और सहायता"), keys: ["category", "category_certificate_no", "accessibility_support", "pwd_type", "pwd_percentage", "minority_status", "religion", "family_income"] },
  { id: "father", title: w("Father", "पिता"), keys: family5("father") },
  { id: "mother", title: w("Mother", "माता"), keys: family5("mother") },
  { id: "guardian", title: w("Guardian", "अभिभावक"), keys: family5("guardian") },
  { id: "class10", title: w("Class 10", "कक्षा 10"), keys: school5("class10") },
  { id: "class12", title: w("Class 12", "कक्षा 12"), keys: school5("class12") },
  { id: "degree", title: w("Degree", "डिग्री"), keys: ["degree_name", "degree_university", "degree_college", "degree_year", "degree_percentage"] },
  { id: "test", title: w("Entrance test", "प्रवेश परीक्षा"), keys: ["test_name", "test_year", "test_roll_number", "test_score"] },
];

const YES_NO: Record<string, Words> = { yes: w("Yes", "हाँ"), no: w("No", "नहीं") };

export const OPTION_WORDS: Record<string, Record<string, Words>> = {
  gender: { female: w("Female", "महिला"), male: w("Male", "पुरुष"), other: w("Other", "अन्य"), prefer_not: w("Prefer not to say", "बताना नहीं चाहते") },
  quota: { general: w("General", "सामान्य"), nri: w("NRI", "एनआरआई"), foreign: w("Foreign national", "विदेशी नागरिक"), management: w("Management", "प्रबंधन") },
  category: { gen: w("General", "सामान्य"), ews: w("EWS", "ईडब्ल्यूएस"), obc_ncl: w("OBC (non creamy layer)", "ओबीसी (नॉन क्रीमी लेयर)"), sc: w("SC", "एससी"), st: w("ST", "एसटी") },
  accessibility_support: YES_NO,
};
/** The answers of a college's own yes or no question. */
export const YES_NO_WORDS = YES_NO;
