import { Button } from "../../../components/ui/button";
import { Icon } from "../../../components/ui/icon";
import { MarginRow } from "../../../components/ui/margin";
import { StatusText } from "../../../components/ui/status-text";
import { parseLang, type Lang } from "../../../lib/messages";
import { H1, Say } from "../../../lib/page-bits";
import { CONSENT_ERRORS, lookup } from "../../../lib/parent-copy";
import { parentPage } from "../../../lib/parent-page";
import { loadParentNotice, UNAVAILABLE } from "../../../lib/public-data";
import { PublicFrame } from "../../../lib/public-frame";

export const dynamic = "force-dynamic";

const COPY: Record<Lang, { relation: string; parent: string; guardian: string; needed: string; collects: string; next: string; lede: string }> = {
  en: { relation: "You are the child's", parent: "Parent", guardian: "Legal guardian", needed: "needed", collects: "What we collect", next: "Agree and add my child", lede: "Read this, then choose what you agree to. Nothing is ticked for you." },
  hi: { relation: "आप बच्चे के हैं", parent: "माता-पिता", guardian: "कानूनी अभिभावक", needed: "ज़रूरी", collects: "हम क्या लेते हैं", next: "सहमत हों और मेरे बच्चे को जोड़ें", lede: "इसे पढ़ें, फिर चुनें कि आप किस पर सहमत हैं। कोई भी विकल्प आपके लिए पहले से चुना हुआ नहीं है।" },
};

export default async function ParentConsent({ searchParams }: { searchParams: Promise<{ error?: string; lang?: string }> }) {
  const q = await searchParams;
  const lang = parseLang(q.lang);
  await parentPage(lang, { verified: true });
  const notice = await loadParentNotice(lang);
  const c = COPY[lang];
  if (!notice) {
    return (
      <PublicFrame lang={lang} path="/parent/consent">
        <MarginRow columnClassName="pt-3">
          <Say tone="warn" alert>{UNAVAILABLE[lang]}</Say>
        </MarginRow>
      </PublicFrame>
    );
  }
  const error = lookup(CONSENT_ERRORS, q.error, lang);
  return (
    <PublicFrame lang={lang} path="/parent/consent">
      <MarginRow>
        <form method="post" action="/api/v1/parent/consent">
          <input type="hidden" name="lang" value={lang} />
          <input type="hidden" name="notice_id" value={notice.id} />
          <H1>{notice.title}</H1>
          <p className="mt-2 mb-2 text-lead text-mut">{notice.intro}</p>
          <details className="group mb-3">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-lead font-semibold text-pri">
              {c.collects}
              <Icon name="chevron" className="transition-transform group-open:rotate-90 motion-reduce:transition-none" />
            </summary>
            <ul className="list-disc pl-5 text-lead">
              {notice.fields.map((f) => (
                <li key={f.key}>{f.label}</li>
              ))}
            </ul>
          </details>
          {error ? <Say tone="hot" alert>{error}</Say> : null}
          <p className="mb-2 text-body text-mut">{c.lede}</p>
          <fieldset className="mb-3">
            <legend className="mb-1 text-lead font-semibold">{c.relation}</legend>
            {(["parent", "legal_guardian"] as const).map((r) => (
              <label key={r} className="flex min-h-11 items-center gap-3 py-1">
                <input type="radio" name="relation" value={r} required className="size-6 flex-none accent-[var(--na-pri)]" />
                <span className="text-lead">{r === "parent" ? c.parent : c.guardian}</span>
              </label>
            ))}
          </fieldset>
          <fieldset className="mb-3">
            <legend className="sr-only">{notice.title}</legend>
            {notice.purposes.map((p) => (
              <label key={p.purpose} className="flex min-h-11 items-start gap-3 py-2">
                <input type="checkbox" name="purpose" value={p.purpose} required={p.required} className="mt-0.5 size-6 flex-none accent-[var(--na-pri)]" />
                <span className="text-lead">
                  <b className="font-semibold">{p.label}</b>
                  {p.required ? <StatusText tone="muted"> ({c.needed})</StatusText> : null}
                  <br />
                  <span className="text-body text-mut">{p.detail}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <p className="mb-4 text-body text-mut">{notice.withdrawal}</p>
          <Button variant="primary" wide type="submit">
            {c.next}
          </Button>
        </form>
      </MarginRow>
    </PublicFrame>
  );
}
