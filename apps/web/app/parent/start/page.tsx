import { Button } from "../../../components/ui/button";
import { MarginRow } from "../../../components/ui/margin";
import { admissionsContact, type Admissions } from "../../../lib/config";
import { parseLang, type Lang } from "../../../lib/messages";
import { pageTitle } from "../../../lib/public-data";
import { link, PublicFrame } from "../../../lib/public-frame";

export const dynamic = "force-dynamic";

// Where the link a young person forwards lands. Until the parent-led start exists (R1-M7), it is closed: it reads nothing
// from the address, stores nothing, and sets no cookie. The random id and the programme hint in the link are for M7.
// A parent who lands here is given the admissions office to call or write to, so the link is never a dead end.
// A number with no break in it, so a narrow phone never leaves "+91" at the end of one line and the rest on the next.
const tight = (number: string): string => number.replace(/ /g, "\u00a0");
type Copy = { title: string; help: (a: Admissions | null) => string; browse: string };
const COPY: Record<Lang, Copy> = {
  en: {
    title: "Parent-led enquiries are not open yet",
    help: (a) => {
      const reach = a?.phone && a.email ? `Call the admissions office on ${tight(a.phone)} or write to ${a.email}` : a?.phone ? `Call the admissions office on ${tight(a.phone)}` : a?.email ? `Write to the admissions office at ${a.email}` : "Ask the admissions office at the college";
      return `You can't enquire for your child online yet. ${reach} and they will help you. You can also read about the programmes, fees and scholarships.`;
    },
    browse: "See the programmes",
  },
  hi: {
    title: "अभिभावक की ओर से पूछताछ अभी शुरू नहीं हुई है",
    help: (a) => {
      const reach = a?.phone && a.email ? `प्रवेश कार्यालय को ${tight(a.phone)} पर फ़ोन करें या ${a.email} पर लिखें` : a?.phone ? `प्रवेश कार्यालय को ${tight(a.phone)} पर फ़ोन करें` : a?.email ? `प्रवेश कार्यालय को ${a.email} पर लिखें` : "कॉलेज के प्रवेश कार्यालय से पूछें";
      return `अभी आप अपने बच्चे की ओर से ऑनलाइन पूछताछ नहीं कर सकते। ${reach}, वे आपकी मदद करेंगे। आप कार्यक्रम, फ़ीस और छात्रवृत्तियों के बारे में भी पढ़ सकते हैं।`;
    },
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
  const a = admissionsContact();
  const linkClass = "inline-grid min-h-11 content-center text-pri underline underline-offset-4";
  return (
    <PublicFrame lang={lang} path="/parent/start">
      <MarginRow>
        <h1 className="mt-1.5 font-serif text-[24px] leading-[1.3] font-semibold tracking-[-0.025em]">{c.title}</h1>
        <p className={a ? "mt-2 mb-1 text-lead text-mut" : "mt-2 mb-3 text-lead text-mut"}>{c.help(a)}</p>
        {a ? (
          <p className="mb-3 flex flex-col">
            {a.phone ? (
              <a className={linkClass} href={`tel:${a.phone.replace(/[^\d+]/g, "")}`}>
                {a.phone}
              </a>
            ) : null}
            {a.email ? (
              <a className={linkClass} href={`mailto:${a.email}`}>
                {a.email}
              </a>
            ) : null}
          </p>
        ) : null}
        <Button variant="primary" asChild>
          <a href={link(lang, "/programmes")}>{c.browse}</a>
        </Button>
      </MarginRow>
    </PublicFrame>
  );
}
