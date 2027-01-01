import type { DocumentsAsked } from "../../app/account/documents/link";
import { applicationSteps } from "../../lib/application-steps";
import { at } from "../../lib/apply-copy";
import type { MyApplication, OptionsAnswer } from "../../lib/apply-view";
import type { Admissions } from "../../lib/config";
import { withQuery } from "../../lib/http";
import type { Lang } from "../../lib/messages";
import type { MyPayments } from "../../lib/payments";
import { onlineOpen } from "../../lib/payments-server";
import { AdmissionsLinks } from "../../lib/page-bits";
import { Button } from "../ui/button";
import { MarginHeading, MarginRow } from "../ui/margin";
import { ApplicationSteps, needsAgreement } from "./steps";

// The application part of the account page: one person's own applications, or one child's, and the way to start one.

type Data = { mine: MyApplication[]; options: OptionsAnswer; /** Read only while an application waits on a fee. */ fees?: MyPayments | null } | null;

/** The applications of a profile whose documents step on this page carries a link to Documents: not a withdrawn one, which has
 *  no steps, nor one whose documents step asks for the agreement instead. */
export const linkedHere = (data: Data, leadId: string): string[] =>
  (data?.mine ?? [])
    .filter((a) => a.lead_id === leadId && a.status !== "withdrawn")
    .filter((a) => a.status === "draft" || !needsAgreement(a, data!.options) || !applicationSteps(a)?.some((s) => s.key === "documents" && s.state === "current"))
    .map((a) => a.id);

/** Whether what a person who just took a consent back needs is on the page itself: "Read and agree" shows, and the college may still answer them. */
export const agreeBelow = (data: Data, who: { leadId: string; consents: { purpose: string; state: string }[] }): boolean =>
  who.consents.some((k) => k.purpose === "counselling_contact" && k.state === "given") && !!data?.mine.some((a) => a.lead_id === who.leadId && needsAgreement(a, data.options));

export function ApplicationBlock({ lang, leadId, child = false, data, admissions, documents = null }: { lang: Lang; leadId: string; child?: boolean; data: Data; admissions: Admissions | null; /** What is asked of each application that takes documents. */ documents?: DocumentsAsked[] | null }) {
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
      {mine.map((a) => {
        const files = documents?.find((d) => d.id === a.id);
        return (
          <div key={a.id} className="pb-2">
            <MarginRow>
              <ul className="list-disc pl-5 text-lead">
                {a.programmes.map((p) => (
                  <li key={p.id}>{p.name[lang]}</li>
                ))}
              </ul>
            </MarginRow>
            <ApplicationSteps a={a} lang={lang} options={data.options} admissions={admissions} documents={files ? withQuery("/account/documents", { lang }) : null} asked={files?.asked ?? 0} fees={{ view: data.fees ?? null, online: onlineOpen(data.fees ?? null), href: withQuery("/account/payments", { child: child ? leadId : undefined, lang }) }} />
          </div>
        );
      })}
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
