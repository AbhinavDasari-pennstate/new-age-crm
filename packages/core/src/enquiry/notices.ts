import type { Lang } from "./catalogue";

// The consent notice (C-1, D3): standalone, itemised, per purpose, in each language, versioned. The wording is data in
// the database (app.consent_notices); the text below is the first version a college installs, kept here so the same
// source feeds the installer, the tests and the local fake. The wording is a draft until a lawyer has read it (plan/followups.md).

export const PURPOSES = [
  "counselling_contact", "application_processing", "scholarship_assessment", "marketing_whatsapp",
  "marketing_email", "marketing_sms", "sharing_with_partner", "contact_child_directly",
] as const;
export type Purpose = (typeof PURPOSES)[number];

/** The purposes the enquiry page asks for. The rest are asked later, at application. */
export const ENQUIRY_PURPOSES: readonly Purpose[] = ["counselling_contact", "marketing_whatsapp", "marketing_email", "marketing_sms"];

export type NoticeSection = {
  title: string;
  intro: string;
  withdrawal: string;
  fields: { key: string; label: string }[];
  purposes: { purpose: Purpose; label: string; detail: string; required: boolean }[];
};
/** The wording for an adult, and (R1-M7) the wording a parent reads before consenting for a child. One version series. */
export type NoticeBody = NoticeSection & { parent?: NoticeSection };
export type Notice = { id: string; version: number; language: Lang; body: NoticeBody };

const isStr = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

/** One section: the rules of app.consent_notice_problem in 20261219100100_consents.sql. A problem is a sentence; null means fine. */
function sectionProblem(body: unknown): string | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return "body must be an object";
  const b = body as Record<string, unknown>;
  for (const k of ["title", "intro", "withdrawal"]) if (!isStr(b[k])) return `${k} must be text`;
  if (!Array.isArray(b.fields) || b.fields.length === 0) return "fields must list the data collected";
  for (const f of b.fields as Record<string, unknown>[]) if (typeof f?.key !== "string" || !isStr(f.label)) return "each field needs a key and a label";
  if (!Array.isArray(b.purposes) || b.purposes.length === 0) return "purposes must list at least one purpose";
  const seen = new Set<string>();
  for (const p of b.purposes as Record<string, unknown>[]) {
    if (typeof p?.purpose !== "string" || !(PURPOSES as readonly string[]).includes(p.purpose)) return "unknown purpose";
    if (seen.has(p.purpose)) return "a purpose is listed twice";
    seen.add(p.purpose);
    if (!isStr(p.label) || !isStr(p.detail) || typeof p.required !== "boolean") return "each purpose needs a label, a detail and a required flag";
  }
  if (!(b.purposes as { purpose: string; required: boolean }[]).some((p) => p.purpose === "counselling_contact" && p.required === true)) {
    return "the counselling contact must be listed as a required purpose";
  }
  return null;
}

/** The same rules as app.consent_notice_problem in 20261219400100_parent_path.sql. A problem is a sentence; null means fine. */
export function noticeProblem(body: unknown): string | null {
  const p = sectionProblem(body);
  if (p !== null) return p;
  const b = body as Record<string, unknown>;
  if (!("parent" in b)) return null;
  const parent = b.parent;
  if (typeof parent !== "object" || parent === null || Array.isArray(parent) || "parent" in parent) return "the parent section is one notice and holds no section of its own";
  const pp = sectionProblem(parent);
  if (pp !== null) return `parent section: ${pp}`;
  const bad = (parent as NoticeSection).purposes.some((x) => x.purpose.startsWith("marketing_") || x.purpose === "sharing_with_partner");
  return bad ? "parent section: a notice to a parent offers no marketing and no sharing" : null;
}

/** The college's name as each notice says it: Latin in the English one, Devanagari in the Hindi one. */
export type CollegeNames = { en: string; hi: string };

export function defaultNotices(college: CollegeNames): { en: NoticeBody; hi: NoticeBody } {
  return {
    en: {
      title: `How ${college.en} uses your details`,
      intro: `You are asking ${college.en} to contact you about admission. This notice says what we collect, why, and how you can change your mind. Nothing is ticked for you.`,
      withdrawal:
        "You can withdraw any consent at any time from your account page, as easily as you gave it. Withdrawing does not undo what we did before. The details of our Data Protection Officer are at the foot of every page.",
      fields: [
        { key: "name", label: "Your name" },
        { key: "contact", label: "The phone number or email address you verify with a code" },
        { key: "dob", label: "Your date of birth, to confirm that you are 18 or over" },
        { key: "state", label: "Your state" },
        { key: "programme", label: "The programme you are interested in" },
      ],
      purposes: [
        { purpose: "counselling_contact", label: "Contact me about my enquiry", required: true,
          detail: "A counsellor may call, send an SMS or write to you about the programme you asked about and answer your questions. We need this to take your enquiry forward." },
        { purpose: "marketing_whatsapp", label: "Send me updates on WhatsApp", required: false,
          detail: "News about dates, events and offers from the college, by WhatsApp message. Optional." },
        { purpose: "marketing_email", label: "Send me updates by email", required: false,
          detail: "News about dates, events and offers from the college, by email. Optional." },
        { purpose: "marketing_sms", label: "Send me updates by SMS", required: false,
          detail: "News about dates, events and offers from the college, by text message. Optional." },
      ],
      parent: {
        title: `How ${college.en} uses your child's details`,
        intro: `You are asking ${college.en} to contact you about your child's admission. A child's details are taken only with the consent of a parent or legal guardian whose identity has been checked. Nothing is ticked for you.`,
        withdrawal:
          "You can withdraw any consent at any time from your account page, as easily as you gave it. When your child turns 18 they decide for themselves: your account page will show it, and your consent is replaced by theirs. Withdrawing does not undo what we did before. The details of our Data Protection Officer are at the foot of every page.",
        fields: [
          { key: "parent_name", label: "Your name and date of birth, to confirm that you are an adult" },
          { key: "contact", label: "The phone number or email address you verify with a code" },
          { key: "child_name", label: "Your child's name" },
          { key: "child_dob", label: "Your child's date of birth, to confirm that they are under 18" },
          { key: "state", label: "Your state" },
          { key: "programme", label: "The programme your child is interested in" },
          { key: "child_phone", label: "Your child's own phone number, only if you choose to give it" },
        ],
        purposes: [
          { purpose: "counselling_contact", label: "Contact me about my child's enquiry", required: true,
            detail: "A counsellor may call, send an SMS or write to you about the programme you asked about and answer your questions. We need this to take the enquiry forward." },
          { purpose: "contact_child_directly", label: "Contact my child on their own number", required: false,
            detail: "Only if you give your child's number. A counsellor may call or text your child about the same enquiry. Optional." },
        ],
      },
    },
    hi: {
      title: `${college.hi} आपकी जानकारी का उपयोग कैसे करता है`,
      intro: `आप ${college.hi} से प्रवेश के बारे में संपर्क करने का अनुरोध कर रहे हैं। यह सूचना बताती है कि हम कौन-सी जानकारी लेते हैं, क्यों लेते हैं, और आप अपना निर्णय कैसे बदल सकते हैं। कोई भी विकल्प आपके लिए पहले से चुना हुआ नहीं है।`,
      withdrawal:
        "आप अपनी कोई भी सहमति कभी भी अपने खाते के पेज से उतनी ही आसानी से वापस ले सकते हैं जितनी आसानी से दी थी। वापस लेने से पहले किया गया काम नहीं बदलता। हमारे डेटा संरक्षण अधिकारी का संपर्क हर पेज के नीचे दिया है।",
      fields: [
        { key: "name", label: "आपका नाम" },
        { key: "contact", label: "वह फ़ोन नंबर या ईमेल पता जिसे आप कोड से सत्यापित करते हैं" },
        { key: "dob", label: "आपकी जन्मतिथि, यह पुष्टि करने के लिए कि आप 18 वर्ष या उससे अधिक के हैं" },
        { key: "state", label: "आपका राज्य" },
        { key: "programme", label: "वह पाठ्यक्रम जिसमें आपकी रुचि है" },
      ],
      purposes: [
        { purpose: "counselling_contact", label: "मेरी पूछताछ के बारे में मुझसे संपर्क करें", required: true,
          detail: "एक काउंसलर आपके बताए पाठ्यक्रम के बारे में आपको फ़ोन, एसएमएस या ईमेल कर सकता है और आपके सवालों के जवाब दे सकता है। आपकी पूछताछ आगे बढ़ाने के लिए यह आवश्यक है।" },
        { purpose: "marketing_whatsapp", label: "मुझे WhatsApp पर अपडेट भेजें", required: false,
          detail: "कॉलेज की तिथियों, कार्यक्रमों और ऑफ़र की जानकारी WhatsApp संदेश से। यह वैकल्पिक है।" },
        { purpose: "marketing_email", label: "मुझे ईमेल से अपडेट भेजें", required: false,
          detail: "कॉलेज की तिथियों, कार्यक्रमों और ऑफ़र की जानकारी ईमेल से। यह वैकल्पिक है।" },
        { purpose: "marketing_sms", label: "मुझे एसएमएस से अपडेट भेजें", required: false,
          detail: "कॉलेज की तिथियों, कार्यक्रमों और ऑफ़र की जानकारी टेक्स्ट संदेश से। यह वैकल्पिक है।" },
      ],
      parent: {
        title: `${college.hi} आपके बच्चे की जानकारी का उपयोग कैसे करता है`,
        intro: `आप ${college.hi} से अपने बच्चे के प्रवेश के बारे में संपर्क करने का अनुरोध कर रहे हैं। बच्चे की जानकारी केवल ऐसे माता-पिता या कानूनी अभिभावक की सहमति से ली जाती है जिनकी पहचान जाँची जा चुकी हो। कोई भी विकल्प आपके लिए पहले से चुना हुआ नहीं है।`,
        withdrawal:
          "आप अपनी कोई भी सहमति कभी भी अपने खाते के पेज से उतनी ही आसानी से वापस ले सकते हैं जितनी आसानी से दी थी। जब आपका बच्चा 18 वर्ष का हो जाएगा तो निर्णय वह स्वयं लेगा: आपके खाते का पेज यह दिखाएगा और आपकी सहमति की जगह उसकी सहमति ले लेगी। वापस लेने से पहले किया गया काम नहीं बदलता। हमारे डेटा संरक्षण अधिकारी का संपर्क हर पेज के नीचे दिया है।",
        fields: [
          { key: "parent_name", label: "आपका नाम और जन्मतिथि, यह पुष्टि करने के लिए कि आप वयस्क हैं" },
          { key: "contact", label: "वह फ़ोन नंबर या ईमेल पता जिसे आप कोड से सत्यापित करते हैं" },
          { key: "child_name", label: "आपके बच्चे का नाम" },
          { key: "child_dob", label: "आपके बच्चे की जन्मतिथि, यह पुष्टि करने के लिए कि वह 18 वर्ष से कम का है" },
          { key: "state", label: "आपका राज्य" },
          { key: "programme", label: "वह पाठ्यक्रम जिसमें आपके बच्चे की रुचि है" },
          { key: "child_phone", label: "आपके बच्चे का अपना फ़ोन नंबर, केवल तभी जब आप देना चाहें" },
        ],
        purposes: [
          { purpose: "counselling_contact", label: "मेरे बच्चे की पूछताछ के बारे में मुझसे संपर्क करें", required: true,
            detail: "एक काउंसलर आपके बताए पाठ्यक्रम के बारे में आपको फ़ोन, एसएमएस या ईमेल कर सकता है और आपके सवालों के जवाब दे सकता है। पूछताछ आगे बढ़ाने के लिए यह आवश्यक है।" },
          { purpose: "contact_child_directly", label: "मेरे बच्चे से उसके अपने नंबर पर संपर्क करें", required: false,
            detail: "केवल तभी जब आप बच्चे का नंबर दें। एक काउंसलर उसी पूछताछ के बारे में आपके बच्चे को फ़ोन या संदेश कर सकता है। यह वैकल्पिक है।" },
        ],
      },
    },
  };
}

/** SQL for the college's operator to run once (and again for each new version): publishes both languages together. */
export function publishNoticeSql(college: CollegeNames): string {
  const n = defaultNotices(college);
  const lit = (o: unknown) => `'${JSON.stringify(o).replace(/'/g, "''")}'::jsonb`;
  return `select api.svc_publish_consent_notice(\n  ${lit(n.en)},\n  ${lit(n.hi)}\n);\n`;
}
