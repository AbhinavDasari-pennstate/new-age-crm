import { ASKED_OF, feePerLabel, formatInr } from "@newage/core/enquiry-client";
import { notFound } from "next/navigation";
import { EligibilityChecker, type EligibilityCopy } from "../../../components/public/eligibility-checker";
import { Button } from "../../../components/ui/button";
import { MarginHeading, MarginNote, MarginRow } from "../../../components/ui/margin";
import { StatusText } from "../../../components/ui/status-text";
import { copy as documentsCopy } from "../../../lib/documents-copy";
import { parseLang, type Lang } from "../../../lib/messages";
import { durationLabel, levelLabel } from "../../../lib/programme-text";
import { loadCatalogue, pageTitle, UNAVAILABLE } from "../../../lib/public-data";
import { link, PublicFrame } from "../../../lib/public-frame";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ lang?: string }> };

type Copy = { back: string; duration: string; entrance: string; fees: string; noFees: string; scholarships: string; noScholarships: string; requirements: string; eligibility: string; eligibilityLede: (q: string, pct: number) => string; noRule: string; prospectus: string; noProspectus: string; enquire: string; checker: EligibilityCopy };
const COPY: Record<Lang, Copy> = {
  en: {
    back: "All programmes",
    duration: "Duration",
    entrance: "How admission is decided",
    fees: "Fees",
    noFees: "The college has not published the fees for this programme yet. Please ask the admissions office.",
    scholarships: "Scholarships",
    noScholarships: "No scholarships are listed for this programme.",
    requirements: "Documents you will need",
    eligibility: "Are you eligible?",
    eligibilityLede: (q, pct) => `The programme asks for ${q} with at least ${pct}% overall. Type your marks to see. They stay on this device: nothing is sent anywhere.`,
    noRule: "The college has not published an eligibility rule for this programme. Please ask the admissions office.",
    prospectus: "Download the prospectus (PDF)",
    noProspectus: "There is no prospectus for this programme yet.",
    enquire: "Enquire about this programme",
    checker: {
      overall: "Overall marks (%)",
      hint: "For example 72.5",
      subject: "{name} marks (%)",
      incomplete: "Fill in every mark to see the result.",
      meets: "Your marks meet what this programme asks for.",
      below: "Your marks are below what this programme asks for.",
      shortfall: "{name}: the programme asks for {need}%, you entered {have}%.",
      overallName: "Overall",
    },
  },
  hi: {
    back: "सभी कार्यक्रम",
    duration: "अवधि",
    entrance: "प्रवेश कैसे तय होता है",
    fees: "फ़ीस",
    noFees: "कॉलेज ने इस कार्यक्रम की फ़ीस अभी प्रकाशित नहीं की है। कृपया प्रवेश कार्यालय से पूछें।",
    scholarships: "छात्रवृत्तियाँ",
    noScholarships: "इस कार्यक्रम के लिए कोई छात्रवृत्ति सूचीबद्ध नहीं है।",
    requirements: "ज़रूरी दस्तावेज़",
    eligibility: "क्या आप पात्र हैं?",
    eligibilityLede: (q, pct) => `इस कार्यक्रम के लिए ${q} में कुल कम से कम ${pct}% चाहिए। अपने अंक लिखकर देखें। वे इसी डिवाइस पर रहते हैं: कहीं नहीं भेजे जाते।`,
    noRule: "कॉलेज ने इस कार्यक्रम का पात्रता नियम अभी प्रकाशित नहीं किया है। कृपया प्रवेश कार्यालय से पूछें।",
    prospectus: "प्रॉस्पेक्टस डाउनलोड करें (PDF)",
    noProspectus: "इस कार्यक्रम का प्रॉस्पेक्टस अभी उपलब्ध नहीं है।",
    enquire: "इस कार्यक्रम के बारे में पूछें",
    checker: {
      overall: "कुल अंक (%)",
      hint: "जैसे 72.5",
      subject: "{name} के अंक (%)",
      incomplete: "नतीजा देखने के लिए सभी अंक भरें।",
      meets: "आपके अंक इस कार्यक्रम की ज़रूरत पूरी करते हैं।",
      below: "आपके अंक इस कार्यक्रम की ज़रूरत से कम हैं।",
      shortfall: "{name}: कार्यक्रम में {need}% चाहिए, आपने {have}% लिखा।",
      overallName: "कुल",
    },
  },
};

export async function generateMetadata({ params, searchParams }: Props) {
  const lang = parseLang((await searchParams).lang);
  const data = await loadCatalogue();
  const slug = (await params).slug;
  return pageTitle(lang, data?.programmes.find((x) => x.slug === slug)?.name[lang] ?? COPY[lang].back);
}

export default async function ProgrammePage({ params, searchParams }: Props) {
  const lang = parseLang((await searchParams).lang);
  const { slug } = await params;
  const data = await loadCatalogue();
  const c = COPY[lang];
  if (data === null) {
    return (
      <PublicFrame lang={lang} path={`/programmes/${slug}`} current="programmes">
        <MarginRow columnClassName="pt-3">
          <p role="status" className="text-lead">
            <StatusText tone="warn">{UNAVAILABLE[lang]}</StatusText>
          </p>
        </MarginRow>
      </PublicFrame>
    );
  }
  const p = data.programmes.find((x) => x.slug === slug);
  if (!p) notFound();
  const duration = durationLabel(p.duration_months, lang);
  // The one list, kept in Setup, Documents: what everybody sends first, then what only some do, under a line that says who.
  const documents = documentsCopy(lang);
  const lists = ASKED_OF.map((who) => ({ who, types: p.documents.filter((d) => d.for === who).map((d) => d.type) })).filter((l) => l.types.length > 0);
  return (
    <PublicFrame lang={lang} path={`/programmes/${p.slug}`} current="programmes">
      <MarginRow margin={<MarginNote strong={p.level}>{duration}</MarginNote>} marginClassName="pt-2">
        <p className="mt-1">
          <a className="inline-grid min-h-11 content-center text-body text-pri underline underline-offset-4" href={link(lang, "/programmes")}>
            {c.back}
          </a>
        </p>
        <h1 className="font-serif text-[24px] leading-[1.3] font-semibold tracking-[-0.025em]">{p.name[lang]}</h1>
        <p className="mt-1 text-body text-mut">{[levelLabel(p.level, lang), duration ? `${c.duration}: ${duration}` : null].filter(Boolean).join(lang === "hi" ? "। " : ". ")}</p>
        {p.summary[lang] ? <p className="mt-2 text-lead">{p.summary[lang]}</p> : null}
        {p.entrance_basis ? (
          <p className="mt-2 text-lead">
            <b className="font-semibold">{c.entrance}:</b> {p.entrance_basis[lang]}
          </p>
        ) : null}
        <p className="mt-3">
          <Button variant="primary" wrap asChild>
            <a href={link(lang, "/enquire", { programme: p.slug })}>{c.enquire}</a>
          </Button>
        </p>
      </MarginRow>

      <MarginHeading>{c.fees}</MarginHeading>
      {p.fees.length === 0 ? (
        <MarginRow>
          <p className="text-lead text-mut">{c.noFees}</p>
        </MarginRow>
      ) : (
        p.fees.map((f) => (
          <MarginRow key={f.label.en}>
            <p className="flex items-baseline justify-between gap-3 py-[7px] text-lead">
              <span className="min-w-0">{f.label[lang]}</span>
              <span className="whitespace-nowrap tabular-nums">
                {formatInr(f.amount_inr, lang)} {feePerLabel(f.per, lang)}
              </span>
            </p>
          </MarginRow>
        ))
      )}

      <MarginHeading>{c.scholarships}</MarginHeading>
      {p.scholarships.length === 0 ? (
        <MarginRow>
          <p className="text-lead text-mut">{c.noScholarships}</p>
        </MarginRow>
      ) : (
        p.scholarships.map((s) => (
          <MarginRow key={s.name.en}>
            <p className="py-[7px] text-lead">
              <b className="font-semibold">{s.name[lang]}{lang === "hi" ? "।" : "."}</b> {s.detail[lang]}
            </p>
          </MarginRow>
        ))
      )}

      {lists.length > 0 ? (
        <>
          <MarginHeading>{c.requirements}</MarginHeading>
          {lists.map((l) => (
            <MarginRow key={l.who}>
              {l.who === "all" ? null : <p className="pt-2 text-body font-semibold">{documents.group[l.who]}</p>}
              <ul className="list-disc pl-5 text-lead">
                {l.types.map((type) => (
                  <li key={type} className="py-0.5">
                    {documents.names[type]}
                  </li>
                ))}
              </ul>
            </MarginRow>
          ))}
        </>
      ) : null}

      <MarginHeading>{c.eligibility}</MarginHeading>
      <MarginRow>
        {p.eligibility ? (
          <>
            <p className="mb-3 text-lead text-mut">{c.eligibilityLede(p.eligibility.qualification[lang], p.eligibility.min_percent)}</p>
            <EligibilityChecker rule={p.eligibility} lang={lang} copy={c.checker} />
          </>
        ) : (
          <p className="text-lead text-mut">{c.noRule}</p>
        )}
      </MarginRow>

      <MarginRow columnClassName="pt-4">
        {p.prospectus_file ? (
          <Button variant="secondary" wrap asChild>
            <a href={`/prospectus/${p.prospectus_file}`}>{c.prospectus}</a>
          </Button>
        ) : (
          <p className="text-lead text-mut">{c.noProspectus}</p>
        )}
      </MarginRow>
    </PublicFrame>
  );
}
