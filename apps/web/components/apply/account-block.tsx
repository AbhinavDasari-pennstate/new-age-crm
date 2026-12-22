import { at } from "../../lib/apply-copy";
import type { MyApplication, OptionsAnswer } from "../../lib/apply-view";
import type { Admissions } from "../../lib/config";
import { fmtDate } from "../../lib/dates";
import type { Lang } from "../../lib/messages";
import { AdmissionsLinks } from "../../lib/page-bits";
import { Button } from "../ui/button";
import { MarginHeading, MarginRow } from "../ui/margin";

// "Your application" on the account page: one person's (or one child's) applications, and the way to start one.

const to = (path: string, lang: Lang): string => (lang === "hi" ? `${path}${path.includes("?") ? "&" : "?"}lang=hi` : path);
const resume = (a: MyApplication, lang: Lang): string =>
  `${to(`/account/application/${a.id}${a.resume_section ? `?s=${a.resume_section}` : ""}`, lang)}${a.resume_key && a.resume_section ? `#f-${a.resume_key}` : ""}`;

export function ApplicationBlock({ lang, leadId, data, admissions }: { lang: Lang; leadId: string; data: { mine: MyApplication[]; options: OptionsAnswer } | null; admissions: Admissions | null }) {
  const heading = <MarginHeading>{at(lang, "yourApplication")}</MarginHeading>;
  if (!data) {
    return (
      <>
        {heading}
        <MarginRow>
          <p className="text-lead text-mut">{at(lang, "unavailable")}</p>
        </MarginRow>
      </>
    );
  }
  const mine = data.mine.filter((a) => a.lead_id === leadId);
  const options = data.options.granted ? data.options : null;
  const taken = new Set(mine.map((a) => a.academic_year));
  const canStart = !mine.some((a) => a.status === "draft") && !!options && options.programmes.length > 0 && options.intakes.some((i) => !taken.has(i.academic_year));
  return (
    <>
      {heading}
      {mine.map((a) => (
        <MarginRow key={a.id} columnClassName="pb-2">
          {a.status === "submitted" ? (
            <>
              <p className="text-body text-mut">{at(lang, "sentAs")}</p>
              <p className="text-[18px] leading-[1.4] font-semibold tabular-nums" data-testid="application-number">
                {a.application_number}
              </p>
              {a.submitted_at ? <p className="text-body text-mut">{at(lang, "sentOn", { date: fmtDate(a.submitted_at, lang) })}</p> : null}
            </>
          ) : null}
          <ul className="list-disc pl-5 text-lead">
            {a.programmes.map((p) => (
              <li key={p.id}>{p.name[lang]}</li>
            ))}
          </ul>
          {a.status === "draft" ? (
            <Button variant="primary" asChild wrap className="mt-2">
              <a href={resume(a, lang)}>{at(lang, "resume")}</a>
            </Button>
          ) : (
            <a className="inline-flex min-h-11 min-w-11 items-center font-semibold text-pri underline underline-offset-4" href={to(`/account/application/${a.id}`, lang)}>
              {at(lang, "read")}
            </a>
          )}
        </MarginRow>
      ))}
      {canStart ? (
        <MarginRow>
          {mine.length === 0 ? <p className="mb-2 text-lead">{at(lang, "notStarted")}</p> : null}
          <Button variant="primary" asChild wrap>
            <a href={to(`/account/apply?lead=${leadId}`, lang)}>{at(lang, "start")}</a>
          </Button>
        </MarginRow>
      ) : mine.length === 0 ? (
        <MarginRow>
          <p className="mb-1 text-lead">{at(lang, "notOpen")}</p>
          <AdmissionsLinks contact={admissions} />
        </MarginRow>
      ) : null}
    </>
  );
}
