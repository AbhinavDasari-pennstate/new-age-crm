import { at } from "../../lib/apply-copy";
import type { MyApplication, OptionsAnswer } from "../../lib/apply-view";
import type { Admissions } from "../../lib/config";
import { withQuery } from "../../lib/http";
import type { Lang } from "../../lib/messages";
import { AdmissionsLinks } from "../../lib/page-bits";
import { Button } from "../ui/button";
import { MarginHeading, MarginRow } from "../ui/margin";
import { ApplicationSteps } from "./steps";

// The application part of the account page: one person's own applications, or one child's, and the way to start one.

export function ApplicationBlock({ lang, leadId, child = false, data, admissions }: { lang: Lang; leadId: string; child?: boolean; data: { mine: MyApplication[]; options: OptionsAnswer } | null; admissions: Admissions | null }) {
  const heading = <MarginHeading>{at(lang, child ? "childApplication" : "yourApplication")}</MarginHeading>;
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
        <div key={a.id} className="pb-2">
          <MarginRow>
            <ul className="list-disc pl-5 text-lead">
              {a.programmes.map((p) => (
                <li key={p.id}>{p.name[lang]}</li>
              ))}
            </ul>
          </MarginRow>
          <ApplicationSteps a={a} lang={lang} options={data.options} admissions={admissions} />
        </div>
      ))}
      {canStart ? (
        <MarginRow>
          {mine.length === 0 ? <p className="mb-2 text-lead">{at(lang, "notStarted")}</p> : null}
          <Button variant="primary" asChild wrap>
            <a href={withQuery("/account/apply", { lead: leadId, lang })}>{at(lang, "start")}</a>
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
