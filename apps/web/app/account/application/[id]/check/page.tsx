import { redirect } from "next/navigation";
import { Answers } from "../../../../../components/apply/answers";
import { labelOf } from "../../../../../components/apply/field";
import { Button } from "../../../../../components/ui/button";
import { MarginHeading, MarginRow } from "../../../../../components/ui/margin";
import { at, wholeError } from "../../../../../lib/apply-copy";
import { applicant, ApplyFrame, NothingFound, readView } from "../../../../../lib/apply-page";
import { openValues } from "../../../../../lib/apply-save";
import { admissionsContact } from "../../../../../lib/config";
import { AdmissionsLinks, H1, Say } from "../../../../../lib/page-bits";

export const dynamic = "force-dynamic";

export default async function Check({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; lang?: string }> }) {
  const [{ id }, q] = await Promise.all([params, searchParams]);
  const { session, lang } = await applicant(q.lang);
  const view = await readView(session, id);
  if (!view) return <NothingFound lang={lang} />;
  const path = `/account/application/${view.application.id}`;
  const href = (p: string, hash = ""): string => `${lang === "hi" ? `${p}${p.includes("?") ? "&" : "?"}lang=hi` : p}${hash}`;
  // Sent, closed or waiting for consent: the application's own page says so.
  if (view.application.status !== "draft" || !view.open || !view.consent) redirect(href(path));
  const { values, unreadable } = await openValues(view);
  const error = wholeError(lang, q.error);
  const left = view.missing.length;
  const back = (
    <a className="inline-flex min-h-11 min-w-11 items-center font-semibold text-pri underline underline-offset-4" href={href(path)}>
      {at(lang, "back")}
    </a>
  );

  return (
    <ApplyFrame lang={lang} path={`${path}/check`}>
      <MarginRow>
        <H1>{at(lang, "checkTitle")}</H1>
        {error ? (
          <Say tone="hot" alert>
            {error}
          </Say>
        ) : null}
        {left > 0 ? <Say tone="warn">{left === 1 ? at(lang, "oneLeft") : at(lang, "left", { n: left })}</Say> : null}
      </MarginRow>
      {left > 0 ? (
        <>
          <MarginHeading>{at(lang, "missing")}</MarginHeading>
          <MarginRow>
            <ul>
              {view.missing.map((m) => {
                const section = view.sections.find((s) => s.id === m.section);
                const field = section?.fields.find((f) => f.key === m.key);
                if (!section || !field) return null;
                return (
                  <li key={m.key}>
                    <a className="inline-block min-h-11 min-w-11 py-2 text-lead text-pri underline underline-offset-4" href={href(`${path}?s=${section.id}`, `#f-${field.key}`)}>
                      {labelOf(field, lang)}
                    </a>
                  </li>
                );
              })}
            </ul>
          </MarginRow>
        </>
      ) : null}
      <Answers view={view} values={values} unreadable={unreadable} lang={lang} />
      <MarginRow columnClassName="pt-4">
        {left === 0 ? (
          <form method="post" action="/api/v1/application/submit">
            <input type="hidden" name="lang" value={lang} />
            <input type="hidden" name="app" value={view.application.id} />
            <p className="mb-1 text-lead">{at(lang, "noChange")}</p>
            <AdmissionsLinks contact={admissionsContact()} />
            <Button variant="primary" wide type="submit">
              {at(lang, "send")}
            </Button>
          </form>
        ) : null}
        {back}
      </MarginRow>
    </ApplyFrame>
  );
}
