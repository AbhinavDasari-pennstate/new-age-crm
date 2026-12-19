import { formatDate, formatDateShort } from "@newage/core/enquiry-client";
import { Button } from "../components/ui/button";
import { MarginNote, MarginRow } from "../components/ui/margin";
import { StatusText } from "../components/ui/status-text";
import { parseLang, type Lang } from "../lib/messages";
import { college } from "../lib/portal";
import { loadCatalogue, pageTitle, UNAVAILABLE } from "../lib/public-data";
import { link, PublicFrame } from "../lib/public-frame";

export const dynamic = "force-dynamic";

type Search = Promise<{ lang?: string }>;

const COPY: Record<Lang, { title: (c: string) => string; lede: string; programmes: string; enquire: string; check: string; intake: (year: string) => string; opens: string; closes: string; opened: (d: string) => string; closing: (d: string) => string; none: string }> = {
  en: {
    title: (c) => `Admissions at ${c}`,
    lede: "Look at the programmes, check whether you are eligible and read the fees. You do not have to give us anything to do this.",
    programmes: "See the programmes",
    enquire: "Enquire about a programme",
    check: "Each programme page has a checker that runs on your own phone. Your marks are not sent anywhere.",
    intake: (y) => `Admissions ${y}`,
    opens: "Opens",
    closes: "Closes",
    opened: (d) => `Applications opened on ${d}.`,
    closing: (d) => `Applications close on ${d}.`,
    none: "The dates for the next intake have not been published yet.",
  },
  hi: {
    title: (c) => `${c} में प्रवेश`,
    lede: "कार्यक्रम देखें, जाँचें कि आप पात्र हैं या नहीं, और फ़ीस पढ़ें। इसके लिए आपको हमें कुछ भी देने की ज़रूरत नहीं।",
    programmes: "कार्यक्रम देखें",
    enquire: "किसी कार्यक्रम के बारे में पूछें",
    check: "हर कार्यक्रम के पेज पर एक जाँच है जो आपके अपने फ़ोन पर चलती है। आपके अंक कहीं नहीं भेजे जाते।",
    intake: (y) => `प्रवेश ${y}`,
    opens: "शुरू",
    closes: "अंतिम तिथि",
    opened: (d) => `आवेदन ${d} को शुरू हुए।`,
    closing: (d) => `आवेदन की अंतिम तिथि ${d} है।`,
    none: "अगले सत्र की तिथियाँ अभी प्रकाशित नहीं हुई हैं।",
  },
};

export async function generateMetadata({ searchParams }: { searchParams: Search }) {
  const lang = parseLang((await searchParams).lang);
  return pageTitle(lang, COPY[lang].title(college(process.env, lang).name));
}

export default async function Home({ searchParams }: { searchParams: Search }) {
  const lang = parseLang((await searchParams).lang);
  const c = COPY[lang];
  const data = await loadCatalogue();
  const name = college(process.env, lang).name;
  return (
    <PublicFrame lang={lang} path="/" current="home">
      <MarginRow>
        <h1 className="mt-1.5 font-serif text-[24px] leading-[1.3] font-semibold tracking-[-0.025em]">{c.title(name)}</h1>
        <p className="mt-2 mb-3 text-lead text-mut">{c.lede}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" asChild>
            <a href={link(lang, "/programmes")}>{c.programmes}</a>
          </Button>
          <Button variant="secondary" asChild>
            <a href={link(lang, "/enquire")}>{c.enquire}</a>
          </Button>
        </div>
        <p className="mt-3 text-body text-mut">{c.check}</p>
      </MarginRow>
      {data === null ? (
        <MarginRow columnClassName="pt-3">
          <p role="status" className="text-lead">
            <StatusText tone="warn">{UNAVAILABLE[lang]}</StatusText>
          </p>
        </MarginRow>
      ) : data.intakes.length === 0 ? (
        <MarginRow columnClassName="pt-3">
          <p className="text-lead text-mut">{c.none}</p>
        </MarginRow>
      ) : (
        data.intakes.map((i) => (
          <MarginRow
            key={i.academic_year}
            margin={i.closes_on ? <MarginNote strong={formatDate(i.closes_on, lang)} short={formatDateShort(i.closes_on, lang)}>{c.closes}</MarginNote> : i.opens_on ? <MarginNote strong={formatDate(i.opens_on, lang)} short={formatDateShort(i.opens_on, lang)}>{c.opens}</MarginNote> : null}
            marginClassName="pt-3"
            columnClassName="pt-3"
          >
            <h2 className="font-serif text-name font-semibold text-pri">{c.intake(i.academic_year)}</h2>
            <p className="text-lead">{[i.opens_on ? c.opened(formatDate(i.opens_on, lang)) : null, i.closes_on ? c.closing(formatDate(i.closes_on, lang)) : null].filter(Boolean).join(" ")}</p>
          </MarginRow>
        ))
      )}
    </PublicFrame>
  );
}
