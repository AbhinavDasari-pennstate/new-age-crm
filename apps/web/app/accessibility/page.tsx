import { MarginHeading, MarginRow } from "../../components/ui/margin";
import { dpoContact } from "../../lib/config";
import { parseLang, type Lang } from "../../lib/messages";
import { college } from "../../lib/portal";
import { pageTitle } from "../../lib/public-data";
import { PublicFrame } from "../../lib/public-frame";

export const dynamic = "force-dynamic";

type Search = Promise<{ lang?: string }>;
type Copy = { title: string; lede: (c: string) => string; standard: string; standardBody: string; done: string; doneItems: string[]; limits: string; limitsItems: string[]; tell: string; tellBody: string; noContact: string };
const COPY: Record<Lang, Copy> = {
  en: {
    title: "Accessibility statement",
    lede: (c) => `How easy ${c}'s admissions pages are to use, and what to do when they are not.`,
    standard: "What we aim for",
    standardBody: "We aim for the Web Content Accessibility Guidelines 2.2, level AA, on every public page, in English and in Hindi.",
    done: "What we have done",
    doneItems: [
      "Every page can be used with a keyboard alone, and the place you are at is always visible.",
      "Pages work with a screen reader: headings, labels and messages are marked up, and each field says what it is for.",
      "Text can be enlarged to twice its size without losing anything, and buttons and links are at least 44 pixels tall.",
      "Colour is never the only sign of anything, and text contrast meets the guideline in both light and dark.",
      "The pages follow your phone's light or dark setting and need no script to read.",
    ],
    limits: "What is not perfect yet",
    limitsItems: [
      "The check that tells people from programs before we send a code is provided by Cloudflare and we cannot change how it looks. If you cannot complete it, contact us and we will help you another way.",
      "The prospectus is a PDF and may not read well in a screen reader. Ask us and we will send it in another form.",
      "The Hindi pages are still being read by native speakers. If something reads wrongly, tell us.",
    ],
    tell: "Tell us",
    tellBody: "If you cannot use something on these pages, write or call the contact below, and say what you were trying to do.",
    noContact: "The college has not yet published a contact for this.",
  },
  hi: {
    title: "सुगम्यता वक्तव्य",
    lede: (c) => `${c} के प्रवेश पेज इस्तेमाल करना कितना आसान है, और जब न हो तो क्या करें।`,
    standard: "हमारा लक्ष्य",
    standardBody: "हम हर सार्वजनिक पेज पर, अंग्रेज़ी और हिन्दी दोनों में, वेब कंटेंट एक्सेसिबिलिटी गाइडलाइंस 2.2 के स्तर AA का लक्ष्य रखते हैं।",
    done: "हमने क्या किया है",
    doneItems: [
      "हर पेज सिर्फ़ कीबोर्ड से चलाया जा सकता है, और आप जहाँ हैं वह जगह हमेशा दिखती है।",
      "पेज स्क्रीन रीडर के साथ चलते हैं: शीर्षक, लेबल और संदेश चिह्नित हैं, और हर खाना बताता है कि वह किसलिए है।",
      "अक्षर दोगुने बड़े किए जा सकते हैं और कुछ कटता नहीं, और बटन और लिंक कम से कम 44 पिक्सल ऊँचे हैं।",
      "रंग कभी किसी बात का अकेला संकेत नहीं है, और अक्षरों का कंट्रास्ट हल्के और गहरे दोनों रूप में मानक पूरा करता है।",
      "पेज आपके फ़ोन की हल्की या गहरी सेटिंग मानते हैं और पढ़ने के लिए किसी स्क्रिप्ट की ज़रूरत नहीं।",
    ],
    limits: "अभी क्या पूरा नहीं है",
    limitsItems: [
      "कोड भेजने से पहले इंसान और प्रोग्राम में फ़र्क करने वाली जाँच Cloudflare की है और उसका रूप हम नहीं बदल सकते। अगर आप उसे पूरा न कर पाएँ तो हमसे संपर्क करें, हम दूसरे तरीके से मदद करेंगे।",
      "प्रॉस्पेक्टस PDF है और स्क्रीन रीडर में ठीक से न पढ़ा जाए। हमसे कहें, हम उसे दूसरे रूप में भेज देंगे।",
      "हिन्दी पेज अभी मूल हिन्दी भाषियों द्वारा पढ़े जा रहे हैं। कुछ गलत पढ़ा जाए तो हमें बताएँ।",
    ],
    tell: "हमें बताएँ",
    tellBody: "अगर आप इन पेजों पर कुछ इस्तेमाल नहीं कर पा रहे, तो नीचे दिए संपर्क पर लिखें या फ़ोन करें, और बताएँ कि आप क्या करना चाह रहे थे।",
    noContact: "कॉलेज ने इसके लिए अभी कोई संपर्क प्रकाशित नहीं किया है।",
  },
};

export async function generateMetadata({ searchParams }: { searchParams: Search }) {
  const lang = parseLang((await searchParams).lang);
  return pageTitle(lang, COPY[lang].title);
}

export default async function Accessibility({ searchParams }: { searchParams: Search }) {
  const lang = parseLang((await searchParams).lang);
  const c = COPY[lang];
  const dpo = dpoContact();
  return (
    <PublicFrame lang={lang} path="/accessibility">
      <MarginRow>
        <h1 className="mt-1.5 font-serif text-[24px] leading-[1.3] font-semibold tracking-[-0.025em]">{c.title}</h1>
        <p className="mt-2 mb-1 text-lead text-mut">{c.lede(college(process.env, lang).name)}</p>
      </MarginRow>
      <MarginHeading>{c.standard}</MarginHeading>
      <MarginRow>
        <p className="text-lead">{c.standardBody}</p>
      </MarginRow>
      <MarginHeading>{c.done}</MarginHeading>
      <MarginRow>
        <ul className="list-disc pl-5 text-lead">
          {c.doneItems.map((t) => (
            <li key={t} className="py-0.5">
              {t}
            </li>
          ))}
        </ul>
      </MarginRow>
      <MarginHeading>{c.limits}</MarginHeading>
      <MarginRow>
        <ul className="list-disc pl-5 text-lead">
          {c.limitsItems.map((t) => (
            <li key={t} className="py-0.5">
              {t}
            </li>
          ))}
        </ul>
      </MarginRow>
      <MarginHeading>{c.tell}</MarginHeading>
      <MarginRow>
        <p className="text-lead">{c.tellBody}</p>
        <p className="mt-2 text-lead">
          {dpo ? (
            <>
              {dpo.name}
              {dpo.email ? (
                <>
                  <br />
                  <a className="inline-grid min-h-11 content-center text-pri underline underline-offset-4" href={`mailto:${dpo.email}`}>
                    {dpo.email}
                  </a>
                </>
              ) : null}
              {dpo.phone ? (
                <>
                  <br />
                  <a className="inline-grid min-h-11 content-center text-pri underline underline-offset-4" href={`tel:${dpo.phone.replace(/[^\d+]/g, "")}`}>
                    {dpo.phone}
                  </a>
                </>
              ) : null}
            </>
          ) : (
            c.noContact
          )}
        </p>
      </MarginRow>
    </PublicFrame>
  );
}
