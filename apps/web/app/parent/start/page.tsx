import { Button } from "../../../components/ui/button";
import { MarginRow } from "../../../components/ui/margin";
import { parseLang, type Lang } from "../../../lib/messages";
import { pageTitle } from "../../../lib/public-data";
import { link, PublicFrame } from "../../../lib/public-frame";

export const dynamic = "force-dynamic";

// Where the link a young person forwards lands. Until the parent-led start exists (R1-M7), it is closed: it reads nothing
// from the address, stores nothing, and sets no cookie. The random id and the programme hint in the link are for M7.
const COPY: Record<Lang, { title: string; body: string; browse: string }> = {
  en: {
    title: "Parent-led enquiries are not open yet",
    body: "This college takes enquiries from adults for now. We have kept nothing about the person who sent you this link. You can read about the programmes, fees and scholarships below, and ask the admissions office to contact you another way.",
    browse: "See the programmes",
  },
  hi: {
    title: "अभिभावक की ओर से पूछताछ अभी शुरू नहीं हुई है",
    body: "यह कॉलेज अभी वयस्कों से पूछताछ लेता है। जिसने आपको यह लिंक भेजा उसके बारे में हमने कुछ भी नहीं रखा। आप नीचे कार्यक्रम, फ़ीस और छात्रवृत्तियों के बारे में पढ़ सकते हैं, और प्रवेश कार्यालय से कह सकते हैं कि वे किसी और तरीके से आपसे संपर्क करें।",
    browse: "कार्यक्रम देखें",
  },
};

export async function generateMetadata({ searchParams }: { searchParams: Promise<{ lang?: string }> }) {
  const lang = parseLang((await searchParams).lang);
  return pageTitle(lang, COPY[lang].title);
}

export default async function ParentStart({ searchParams }: { searchParams: Promise<{ lang?: string }> }) {
  const lang = parseLang((await searchParams).lang);
  const c = COPY[lang];
  return (
    <PublicFrame lang={lang} path="/parent/start">
      <MarginRow>
        <h1 className="mt-1.5 font-serif text-[24px] leading-[1.3] font-semibold tracking-[-0.025em]">{c.title}</h1>
        <p className="mt-2 mb-3 text-lead text-mut">{c.body}</p>
        <Button variant="primary" asChild>
          <a href={link(lang, "/programmes")}>{c.browse}</a>
        </Button>
      </MarginRow>
    </PublicFrame>
  );
}
