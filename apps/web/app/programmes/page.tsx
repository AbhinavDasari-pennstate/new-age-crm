import { MarginNote, MarginRow } from "../../components/ui/margin";
import { StatusText } from "../../components/ui/status-text";
import { parseLang, type Lang } from "../../lib/messages";
import { durationLabel, feeHeadline, levelLabel } from "../../lib/programme-text";
import { loadCatalogue, pageTitle, UNAVAILABLE } from "../../lib/public-data";
import { link, PublicFrame } from "../../lib/public-frame";

export const dynamic = "force-dynamic";

type Search = Promise<{ lang?: string }>;
const COPY: Record<Lang, { title: string; lede: string; none: string }> = {
  en: { title: "Programmes", lede: "Open a programme to read what it costs, what it asks for and whether you are eligible.", none: "The college has not listed any programmes yet." },
  hi: { title: "कार्यक्रम", lede: "किसी कार्यक्रम को खोलकर देखें कि उसकी फ़ीस क्या है, उसमें क्या चाहिए और क्या आप पात्र हैं।", none: "कॉलेज ने अभी कोई कार्यक्रम सूचीबद्ध नहीं किया है।" },
};

export async function generateMetadata({ searchParams }: { searchParams: Search }) {
  const lang = parseLang((await searchParams).lang);
  return pageTitle(lang, COPY[lang].title);
}

export default async function Programmes({ searchParams }: { searchParams: Search }) {
  const lang = parseLang((await searchParams).lang);
  const c = COPY[lang];
  const data = await loadCatalogue();
  return (
    <PublicFrame lang={lang} path="/programmes" current="programmes">
      <MarginRow>
        <h1 className="mt-1.5 font-serif text-[24px] leading-[1.3] font-semibold tracking-[-0.025em]">{c.title}</h1>
        <p className="mt-2 mb-1 text-lead text-mut">{c.lede}</p>
      </MarginRow>
      {data === null ? (
        <MarginRow columnClassName="pt-3">
          <p role="status" className="text-lead">
            <StatusText tone="warn">{UNAVAILABLE[lang]}</StatusText>
          </p>
        </MarginRow>
      ) : data.programmes.length === 0 ? (
        <MarginRow columnClassName="pt-3">
          <p className="text-lead text-mut">{c.none}</p>
        </MarginRow>
      ) : (
        data.programmes.map((p) => (
          <MarginRow
            key={p.id}
            margin={<MarginNote strong={p.level}>{durationLabel(p.duration_months, lang)}</MarginNote>}
            marginClassName="pt-3"
            columnClassName="pt-3"
          >
            <h2 className="font-serif text-name font-semibold">
              <a className="inline-grid min-h-11 content-center text-pri underline underline-offset-4" href={link(lang, `/programmes/${p.slug}`)}>
                {p.name[lang]}
              </a>
            </h2>
            {p.summary[lang] ? <p className="text-lead">{p.summary[lang]}</p> : null}
            <p className="mt-0.5 text-body text-mut">{[levelLabel(p.level, lang), feeHeadline(p, lang)].filter(Boolean).join(lang === "hi" ? "। " : ". ")}</p>
          </MarginRow>
        ))
      )}
    </PublicFrame>
  );
}
