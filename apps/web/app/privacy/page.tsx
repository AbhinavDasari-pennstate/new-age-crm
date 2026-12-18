import { MarginHeading, MarginRow } from "../../components/ui/margin";
import { StatusText } from "../../components/ui/status-text";
import { dpoContact } from "../../lib/config";
import { parseLang, type Lang } from "../../lib/messages";
import { college } from "../../lib/portal";
import { loadNotice, pageTitle } from "../../lib/public-data";
import { PublicFrame } from "../../lib/public-frame";

export const dynamic = "force-dynamic";

type Search = Promise<{ lang?: string }>;
const COPY: Record<Lang, { title: string; lede: (c: string) => string; browsing: string; browsingBody: string; minors: string; minorsBody: string; enquiry: string; version: (n: number) => string; required: string; optional: string; collected: string; purposes: string; noNotice: string; rights: string; rightsBody: string; dpo: string; noDpo: string }> = {
  en: {
    title: "Privacy notice",
    lede: (c) => `How ${c} treats your details, in plain words.`,
    browsing: "Browsing this site",
    browsingBody: "The pages you browse (programmes, fees, the eligibility checker, the prospectus) do not ask who you are. They set no cookies, load nothing from other companies, and send nothing you type about your marks to us.",
    minors: "If you are under 18",
    minorsBody: "We do not take the details of anyone under 18 on this site. A parent or guardian starts the enquiry for you, and we keep nothing about you before they agree.",
    enquiry: "When you enquire",
    version: (n) => `This is version ${n} of the notice. Each consent you give is recorded with the version you saw.`,
    required: "Needed to answer your enquiry",
    optional: "Optional, off unless you tick it",
    collected: "What we ask for",
    purposes: "What we use it for",
    noNotice: "The notice is not available right now. Please try again in a few minutes.",
    rights: "Your rights",
    rightsBody: "You can ask to see, correct or erase your details, withdraw a consent, or complain, by writing to the Data Protection Officer below.",
    dpo: "Data Protection Officer",
    noDpo: "The college has not yet published the details of its Data Protection Officer.",
  },
  hi: {
    title: "गोपनीयता सूचना",
    lede: (c) => `${c} आपकी जानकारी का क्या करता है, सरल शब्दों में।`,
    browsing: "इस साइट को देखना",
    browsingBody: "जिन पेजों को आप देखते हैं (कार्यक्रम, फ़ीस, पात्रता जाँच, प्रॉस्पेक्टस) वे आपसे आपकी पहचान नहीं पूछते। वे कोई कुकी नहीं रखते, दूसरी कंपनियों से कुछ लोड नहीं करते, और आपके अंकों के बारे में आप जो लिखते हैं वह हमें नहीं भेजते।",
    minors: "अगर आपकी उम्र 18 से कम है",
    minorsBody: "हम इस साइट पर 18 साल से कम उम्र के किसी की जानकारी नहीं लेते। आपके माता-पिता या अभिभावक आपकी ओर से पूछताछ शुरू करते हैं, और उनकी सहमति से पहले हम आपके बारे में कुछ भी नहीं रखते।",
    enquiry: "जब आप पूछताछ करते हैं",
    version: (n) => `यह सूचना का संस्करण ${n} है। आपकी हर सहमति उस संस्करण के साथ दर्ज होती है जो आपने देखा।`,
    required: "आपकी पूछताछ का जवाब देने के लिए ज़रूरी",
    optional: "वैकल्पिक, आप टिक न करें तो बंद",
    collected: "हम क्या माँगते हैं",
    purposes: "हम इसका क्या उपयोग करते हैं",
    noNotice: "सूचना अभी उपलब्ध नहीं है। कृपया कुछ मिनट बाद दोबारा कोशिश करें।",
    rights: "आपके अधिकार",
    rightsBody: "आप अपनी जानकारी देखने, सुधारने या मिटाने, कोई सहमति वापस लेने या शिकायत करने के लिए नीचे दिए डेटा संरक्षण अधिकारी को लिख सकते हैं।",
    dpo: "डेटा संरक्षण अधिकारी",
    noDpo: "कॉलेज ने अभी अपने डेटा संरक्षण अधिकारी का ब्योरा प्रकाशित नहीं किया है।",
  },
};

export async function generateMetadata({ searchParams }: { searchParams: Search }) {
  const lang = parseLang((await searchParams).lang);
  return pageTitle(lang, COPY[lang].title);
}

export default async function Privacy({ searchParams }: { searchParams: Search }) {
  const lang = parseLang((await searchParams).lang);
  const c = COPY[lang];
  const notice = await loadNotice(lang);
  const dpo = dpoContact();
  return (
    <PublicFrame lang={lang} path="/privacy" current="privacy">
      <MarginRow>
        <h1 className="mt-1.5 font-serif text-[24px] leading-[1.3] font-semibold tracking-[-0.025em]">{c.title}</h1>
        <p className="mt-2 mb-1 text-lead text-mut">{c.lede(college(process.env, lang).name)}</p>
      </MarginRow>
      <MarginHeading>{c.browsing}</MarginHeading>
      <MarginRow>
        <p className="text-lead">{c.browsingBody}</p>
      </MarginRow>
      <MarginHeading>{c.minors}</MarginHeading>
      <MarginRow>
        <p className="text-lead">{c.minorsBody}</p>
      </MarginRow>
      <MarginHeading>{c.enquiry}</MarginHeading>
      <MarginRow>
        {notice === null ? (
          <p role="status" className="text-lead">
            <StatusText tone="warn">{c.noNotice}</StatusText>
          </p>
        ) : (
          <>
            <h3 className="font-serif text-name font-semibold">{notice.body.title}</h3>
            <p className="mt-1 text-lead">{notice.body.intro}</p>
            <h4 className="mt-3 text-lead font-semibold">{c.collected}</h4>
            <ul className="list-disc pl-5 text-lead">
              {notice.body.fields.map((f) => (
                <li key={f.key}>{f.label}</li>
              ))}
            </ul>
            <h4 className="mt-3 text-lead font-semibold">{c.purposes}</h4>
            <ul className="text-lead">
              {notice.body.purposes.map((p) => (
                <li key={p.purpose} className="py-1">
                  <b className="font-semibold">{p.label}</b> <StatusText tone="muted">({p.required ? c.required : c.optional})</StatusText>
                  <br />
                  {p.detail}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-lead">{notice.body.withdrawal}</p>
            <p className="mt-2 text-body text-mut">{c.version(notice.version)}</p>
          </>
        )}
      </MarginRow>
      <MarginHeading>{c.rights}</MarginHeading>
      <MarginRow>
        <p className="text-lead">{c.rightsBody}</p>
        <p className="mt-2 text-lead">
          {dpo ? (
            <>
              <b className="font-semibold">{c.dpo}:</b> {dpo.name}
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
            c.noDpo
          )}
        </p>
      </MarginRow>
    </PublicFrame>
  );
}
