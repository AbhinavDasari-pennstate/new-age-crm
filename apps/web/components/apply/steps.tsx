import type { ReactNode } from "react";
import { applicationSteps, type Step, type StepKey } from "../../lib/application-steps";
import { at } from "../../lib/apply-copy";
import { copy } from "../../lib/documents-copy";
import type { MyApplication, OptionsAnswer } from "../../lib/apply-view";
import type { Admissions } from "../../lib/config";
import { fmtLong } from "../../lib/dates";
import { withQuery } from "../../lib/http";
import type { Lang } from "../../lib/messages";
import { AdmissionsLinks } from "../../lib/page-bits";
import { pt, type PortalKey } from "../../lib/portal-copy";
import { DayNote } from "../portal/day-note";
import { Button } from "../ui/button";
import { MarginNote, MarginRow } from "../ui/margin";

// Where an application stands (blueprint 7.34): a row for each step, its date in the margin and its name in the column. The step waited on now is the
// one strong thing: it says what happens next and offers the one thing the person can do. Nothing here is a button to a page that does not exist.

const read = "inline-flex min-h-11 min-w-11 items-center font-semibold text-pri underline underline-offset-4";

/** The exact section and field a draft was left at. The reminder link goes to the same address. */
export const resumeHref = (a: MyApplication, lang: Lang): string =>
  `${withQuery(`/account/application/${a.id}`, { s: a.resume_section ?? undefined, lang })}${a.resume_key && a.resume_section ? `#f-${a.resume_key}` : ""}`;

const NOW_NAME: Partial<Record<StepKey, PortalKey>> = { fee_paid: "application_fee", accepted: "now_accepted", fee_received: "admission_fee", checks: "now_checks" };
const nowName = (a: MyApplication, key: StepKey): PortalKey => (a.status === "checks_complete" ? "now_confirmed" : (NOW_NAME[key] ?? `step_${key}`));

/** The one thing to do is to agree: an application that can still go on, and no agreement in force for it. From the offer on, the offer and its
 *  last day matter more, and the application page still asks. */
export function needsAgreement(a: MyApplication, options: OptionsAnswer | null): boolean {
  if (!options?.granted || options.consent) return false;
  if (a.status === "draft") return options.intakes.some((i) => i.academic_year === a.academic_year) && a.programmes.every((p) => options.programmes.some((x) => x.id === p.id));
  return !!applicationSteps(a)?.some((s) => s.state === "current" && ["fee_paid", "documents", "review"].includes(s.key));
}

function Next({ a, lang, step, options, admissions, documents, asked }: { a: MyApplication; lang: Lang; step: Step; options: OptionsAnswer | null; admissions: Admissions | null; documents: string | null; asked: number }) {
  const view = withQuery(`/account/application/${a.id}`, { lang });
  const say = (text: string) => <p className="mt-1 text-lead">{text}</p>;
  const ask = <AdmissionsLinks contact={admissions} />;
  const readIt = (
    <a className={read} href={view}>
      {at(lang, "read")}
    </a>
  );
  const sent = (text: ReactNode, asking = false) => (
    <>
      {text}
      {asking ? ask : null}
      {readIt}
    </>
  );
  if (a.status === "draft") {
    const o = options?.granted ? options : null;
    // Closed for this year, or a programme no longer taken: the page reads back and nothing is offered that would not work.
    if (o && !o.intakes.some((i) => i.academic_year === a.academic_year)) return sent(say(at(lang, "closedDraft")), true);
    if (o && a.programmes.some((p) => !o.programmes.some((x) => x.id === p.id))) {
      return (
        <>
          {say(at(lang, "programmeClosed"))}
          {ask}
          <a className={read} href={withQuery("/account/apply", { lead: a.lead_id, app: a.id, lang })}>
            {at(lang, "changeChoices")}
          </a>
        </>
      );
    }
    const agreed = !needsAgreement(a, options);
    return (
      <>
        {say(pt(lang, agreed ? "nextDraft" : "nextAgree"))}
        <Button variant="primary" asChild wrap className="mt-2">
          <a href={agreed ? resumeHref(a, lang) : view}>{agreed ? at(lang, "resume") : pt(lang, "agree")}</a>
        </Button>
      </>
    );
  }
  // Sent, and no agreement is in force: nothing about the fee, the documents or the review is promised until it is given.
  if (needsAgreement(a, options)) {
    return (
      <>
        {say(pt(lang, "nextAgreeSent"))}
        <Button variant="primary" asChild wrap className="mt-2">
          <a href={view}>{pt(lang, "agree")}</a>
        </Button>
      </>
    );
  }
  switch (step.key) {
    case "fee_paid":
      return sent(say(pt(lang, "nextFee")), true);
    case "documents":
      return sent(
        <>
          {/* "It will tell you if it needs anything" is no longer so once it asks. */}
          {asked > 0 ? null : say(pt(lang, "nextDocuments"))}
          {documents ? (
            <a className={`${read} mr-5`} href={documents}>
              {asked > 0 ? copy(lang).asked.link(asked) : copy(lang).link}
            </a>
          ) : null}
        </>,
      );
    case "review":
      return sent(say(pt(lang, "nextReview")));
    case "accepted":
      return sent(
        <>
          {say(pt(lang, "nextAccept"))}
          {a.dates.offer_expires_at ? say(pt(lang, "answerBy", { date: fmtLong(a.dates.offer_expires_at, lang) })) : null}
        </>,
        true,
      );
    case "fee_received":
      return sent(say(pt(lang, "nextAdmissionFee")), true);
    case "checks":
      return sent(say(pt(lang, "nextChecks")));
    default:
      return sent(say(pt(lang, a.status === "checks_complete" ? "nextConfirm" : "confirmed")));
  }
}

/** One application's steps. `documents` is the page the documents step leads to, when this list carries that link for the page;
 *  `asked` is how many documents the college asks for. */
export function ApplicationSteps({ a, lang, options, admissions, documents = null, asked = 0 }: { a: MyApplication; lang: Lang; options: OptionsAnswer | null; admissions: Admissions | null; documents?: string | null; asked?: number }) {
  const steps = applicationSteps(a);
  if (!steps) {
    return (
      <MarginRow>
        <p className="py-1 text-lead" data-testid="withdrawn">
          {a.dates.withdrawn_at ? pt(lang, "withdrawnOn", { date: fmtLong(a.dates.withdrawn_at, lang) }) : pt(lang, "withdrawn")}
        </p>
      </MarginRow>
    );
  }
  return (
    <ol>
      {steps.map((step) => {
        const now = step.state === "current";
        const note = step.date ? <DayNote at={step.date} lang={lang} /> : now ? <MarginNote strong={pt(lang, "now")} /> : null;
        return (
          <li key={step.key} data-step={step.key} data-state={step.state} aria-current={now ? "step" : undefined}>
            <MarginRow margin={note} marginClassName={now ? "pt-[13px]" : "pt-[9px]"}>
              {now ? (
                <div className="py-2">
                  <p className="font-serif text-section font-semibold">{pt(lang, nowName(a, step.key))}</p>
                  <Next a={a} lang={lang} step={step} options={options} admissions={admissions} documents={documents} asked={asked} />
                </div>
              ) : (
                <div className="py-1.5">
                  <p className={step.state === "done" ? "text-lead" : "text-lead text-mut"}>
                    {step.key === "documents" && documents ? (
                      <a className={read} href={documents}>
                        {pt(lang, "step_documents")}
                      </a>
                    ) : (
                      pt(lang, `step_${step.key}`)
                    )}
                    <span className="sr-only">. {pt(lang, step.state === "done" ? "stateDone" : "stateLater")}</span>
                  </p>
                  {step.key === "application" && step.state === "done" && a.application_number ? (
                    <p className="text-body text-mut">
                      {at(lang, "sentAs")} <span className="font-semibold tabular-nums" data-testid="application-number">{a.application_number}</span>
                    </p>
                  ) : null}
                </div>
              )}
            </MarginRow>
          </li>
        );
      })}
    </ol>
  );
}
