// One programme's form, for tests only: nothing in the product imports it. It has every kind of thing a form holds: fixed
// fields, sealed ones, three conditions and three of the college's own questions.
import type { FormDefinition, FormField, Words } from "./lists";

const w = (en: string, hi: string): Words => ({ en, hi });
const ask = (key: string, label: Words, required = false, extra: Partial<FormField> = {}): FormField => ({ key, required, label, ...extra });
const when = (field: string, value: string): Partial<FormField> => ({ show_if: { field, value } });

export const SAMPLE_FORM: FormDefinition = {
  sections: [
    {
      id: "about",
      title: w("About you", "आपके बारे में"),
      fields: [
        ask("legal_name", w("Full name as on your certificates", "प्रमाणपत्रों के अनुसार पूरा नाम"), true),
        ask("gender", w("Gender", "लिंग"), true),
        ask("nationality", w("Nationality", "राष्ट्रीयता"), true),
        ask("domicile_state", w("State of domicile", "मूल निवास का राज्य"), true),
        ask("quota", w("Quota", "कोटा"), true),
      ],
    },
    {
      id: "family",
      title: w("Family", "परिवार"),
      fields: [ask("father_name", w("Father's name", "पिता का नाम"), true), ask("father_phone", w("Father's phone", "पिता का फ़ोन")), ask("mother_name", w("Mother's name", "माता का नाम"))],
    },
    {
      id: "marks",
      title: w("Marks", "अंक"),
      fields: [
        ask("class12_board", w("Class 12 board", "कक्षा 12 का बोर्ड"), true),
        ask("class12_year", w("Year of passing", "उत्तीर्ण होने का वर्ष"), true),
        ask("class12_percentage", w("Percentage", "प्रतिशत"), true),
        ask("class12_subjects", w("Subjects and marks", "विषय और अंक")),
      ],
    },
    {
      id: "support",
      title: w("Category and support", "श्रेणी और सहायता"),
      fields: [
        ask("category", w("Category", "श्रेणी"), true),
        ask("category_certificate_no", w("Category certificate number", "श्रेणी प्रमाणपत्र संख्या"), true, when("category", "sc")),
        ask("accessibility_support", w("Do you need accessibility support?", "क्या आपको सुगम्यता सहायता चाहिए?"), true),
        ask("pwd_type", w("Type of disability", "दिव्यांगता का प्रकार"), true, when("accessibility_support", "yes")),
        ask("pwd_percentage", w("Percentage of disability", "दिव्यांगता का प्रतिशत"), true, when("accessibility_support", "yes")),
      ],
    },
    {
      id: "nri",
      title: w("NRI details", "एनआरआई विवरण"),
      fields: [ask("passport_no", w("Passport number", "पासपोर्ट संख्या"), true, when("quota", "nri"))],
    },
    {
      id: "choices",
      title: w("Your choices of the college", "कॉलेज के प्रश्न"),
      fields: [
        ask("q_whyus001", w("Why do you want to join this college?", "आप इस कॉलेज में क्यों आना चाहते हैं?"), true, { type: "long_text" }),
        ask("q_hostel01", w("Which hostel room would you like?", "आपको कैसा हॉस्टल कमरा चाहिए?"), false, {
          type: "choice",
          options: [{ value: "shared", ...w("Shared", "साझा") }, { value: "single", ...w("Single", "एकल") }, { value: "none", ...w("No hostel", "हॉस्टल नहीं") }],
        }),
        ask("q_sports01", w("Have you played a sport for your school?", "क्या आपने अपने स्कूल के लिए कोई खेल खेला है?"), false, { type: "yesno" }),
      ],
    },
  ],
};
