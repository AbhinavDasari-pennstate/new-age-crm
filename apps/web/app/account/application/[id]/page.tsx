import { Answers, asked } from "../../../../components/apply/answers";
import { Autosave, type AutosaveCopy } from "../../../../components/apply/autosave";
import { Field } from "../../../../components/apply/field";
import { ApplicationNotice } from "../../../../components/apply/notice";
import { Button } from "../../../../components/ui/button";
import { Icon } from "../../../../components/ui/icon";
import { MarginNote, MarginRow } from "../../../../components/ui/margin";
import { StatusText } from "../../../../components/ui/status-text";
import { at, fieldError, wholeError } from "../../../../lib/apply-copy";
import { drawn, shownKeys } from "../../../../lib/apply-fields";
import { accountHref, applicant, applicationNotice, ApplyFrame, isParent, NothingFound, readOptions, readView } from "../../../../lib/apply-page";
import { openValues } from "../../../../lib/apply-save";
import type { AppView } from "../../../../lib/apply-view";
import { admissionsContact } from "../../../../lib/config";
import { fmtLong } from "../../../../lib/dates";
import { copy } from "../../../../lib/documents-copy";
import type { Lang } from "../../../../lib/messages";
import { AdmissionsLinks, H1, Say } from "../../../../lib/page-bits";

export const dynamic = "force-dynamic";

// One section of a draft per page; a sent application, or a draft that can no longer be changed, reads back without boxes.
type Search = Promise<{ s?: string; bad?: string; took?: string; error?: string; done?: string; lang?: string }>;

const link = "inline-flex min-h-11 min-w-11 items-center font-semibold text-pri underline underline-offset-4";
const FIELD_CODES = ["bad_value", "too_long", "aadhaar", "subject_name", "too_many", "locked", "unknown_field", "failed"];
const TYPES = ["", "phone", "email", "year", "percent", "amount", "number"] as const;

function copyFor(lang: Lang): AutosaveCopy {
  return {
    saving: at(lang, "saving"),
    saved: at(lang, "saved"),
    offline: at(lang, "offline"),
    sessionEnded: at(lang, "sessionEnded"),
    signInAgain: at(lang, "signInAgain"),
    took: at(lang, "took"),
    whole: Object.fromEntries(["no_access", "already_submitted", "consent_needed", "closed", "forbidden", "failed"].map((c) => [c, wholeError(lang, c)!])),
    field: Object.fromEntries(TYPES.flatMap((t) => FIELD_CODES.map((c) => [`${t}.${c}`, fieldError(lang, c, t || "text")]))),
  };
}

const pathOf = (view: AppView): string => `/account/application/${view.application.id}`;
const withLang = (path: string, lang: Lang): string => (lang === "hi" ? `${path}${path.includes("?") ? "&" : "?"}lang=hi` : path);

/** The agreement an application needs and does not have: never given, withdrawn, or the parent's, which ended at 18. */
function Agree({ view, notice, lang }: { view: AppView; notice: Awaited<ReturnType<typeof applicationNotice>>; lang: Lang }) {
  if (!notice) return <p className="my-2 text-lead">{at(lang, "unavailable")}</p>;
  return (
    <form method="post" action="/api/v1/application/consent" className="mt-2">
      <input type="hidden" name="lang" value={lang} />
      <input type="hidden" name="app" value={view.application.id} />
      <input type="hidden" name="lead" value={view.application.lead_id} />
      <ApplicationNotice lang={lang} notice={notice} />
      <Button variant="primary" wide type="submit">
        {at(lang, "continueButton")}
      </Button>
    </form>
  );
}

export default async function ApplicationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Search }) {
  const [{ id }, q] = await Promise.all([params, searchParams]);
  const { session, lang } = await applicant(q.lang);
  const view = await readView(session, id);
  if (!view) return <NothingFound lang={lang} />;
  const { values, unreadable } = await openValues(view);
  const frame = { lang, path: pathOf(view), query: { s: q.s } };
  const error = wholeError(lang, q.error);
  const say = error ? (
    <Say tone="hot" alert>
      {error}
    </Say>
  ) : null;
  const toAccount = (
    <a className={link} href={accountHref(lang)}>
      {at(lang, "account")}
    </a>
  );

  const notice = view.consent ? null : await applicationNotice(lang, await isParent(session));

  if (view.application.status === "submitted") {
    return (
      <ApplyFrame {...frame} query={{}}>
        <MarginRow>
          <H1>{at(lang, q.done === "1" ? "sentTitle" : "application")}</H1>
          <p className="mt-2 text-body text-mut">{at(lang, "sentAs")}</p>
          <p className="text-[18px] leading-[1.4] font-semibold tabular-nums" data-testid="application-number">
            {view.application.application_number}
          </p>
          {view.application.submitted_at ? <p className="text-body text-mut">{at(lang, "sentOn", { date: fmtLong(view.application.submitted_at, lang) })}</p> : null}
          <ul className="mt-2 list-disc pl-5 text-lead">
            {view.application.programmes.map((p) => (
              <li key={p.id}>{p.name[lang]}</li>
            ))}
          </ul>
        </MarginRow>
        {view.consent ? null : (
          <MarginRow columnClassName="pb-4">
            {say}
            <Say tone="warn">{copy(lang).consentNeeded}</Say>
            <Agree view={view} notice={notice} lang={lang} />
          </MarginRow>
        )}
        <Answers view={view} values={values} unreadable={unreadable} lang={lang} />
        <MarginRow columnClassName="pt-3">{toAccount}</MarginRow>
      </ApplyFrame>
    );
  }

  const options = view.open ? await readOptions(session, view.application.lead_id) : null;
  const programmeClosed = !!options?.granted && view.application.programmes.some((p) => !options.programmes.some((o) => o.id === p.id));
  const choicesHref = withLang(`/account/apply?lead=${view.application.lead_id}&app=${view.application.id}`, lang);

  if (!view.open || programmeClosed) {
    return (
      <ApplyFrame {...frame} query={{}}>
        <MarginRow>
          <H1>{at(lang, "application")}</H1>
          {say}
          <p className="my-2 text-lead" data-testid="read-only">
            {at(lang, view.open ? "programmeClosed" : "closedDraft")}
          </p>
          <AdmissionsLinks contact={admissionsContact()} />
          {view.open ? (
            <a className={link} href={choicesHref}>
              {at(lang, "changeChoices")}
            </a>
          ) : null}
        </MarginRow>
        <Answers view={view} values={values} unreadable={unreadable} lang={lang} />
        <MarginRow columnClassName="pt-3">{toAccount}</MarginRow>
      </ApplyFrame>
    );
  }

  if (!view.consent) {
    return (
      <ApplyFrame {...frame} query={{}}>
        <MarginRow>
          <H1>{notice?.title ?? at(lang, "application")}</H1>
          {say}
          <Agree view={view} notice={notice} lang={lang} />
          {toAccount}
        </MarginRow>
      </ApplyFrame>
    );
  }

  const sections = asked(view, values);
  const current = sections.find((s) => s.id === q.s) ?? sections[0];
  if (!current) {
    return (
      <ApplyFrame {...frame}>
        <MarginRow>
          <H1>{at(lang, "application")}</H1>
          <p className="my-2 text-lead">{at(lang, "unavailable")}</p>
          {toAccount}
        </MarginRow>
      </ApplyFrame>
    );
  }
  const whole = view.sections.find((s) => s.id === current.id)!;
  const shown = shownKeys(
    view.sections.flatMap((s) => s.fields),
    (k) => String(values[k] ?? ""),
  );
  const bad = new Map((q.bad ?? "").split(",").map((p) => p.split(".") as [string, string]));
  const took = new Set((q.took ?? "").split(","));
  const lacking = new Set(view.missing.map((m) => m.section));

  return (
    <ApplyFrame {...frame}>
      <form key={current.id} method="post" action="/api/v1/application/save" encType="multipart/form-data">
        <input type="hidden" name="application" value={view.application.id} />
        <input type="hidden" name="s" value={current.id} />
        <input type="hidden" name="lang" value={lang} />
        <MarginRow margin={<MarginNote strong={at(lang, "of", { n: sections.indexOf(current) + 1, total: sections.length })} />} marginClassName="pt-3">
          <H1>{current.title[lang]}</H1>
          {say}
          <div className="mt-3">
            <Autosave application={view.application.id} copy={copyFor(lang)} signInHref={withLang("/sign-in", lang)}>
              {drawn(whole.fields, shown, (k) => values[k]).map(({ field: f, when, hidden }) => (
                <Field
                  key={f.key}
                  field={f}
                  lang={lang}
                  value={values[f.key]}
                  bad={bad.get(f.key)}
                  took={took.has(f.key)}
                  unreadable={unreadable.has(f.key)}
                  when={when}
                  hidden={hidden}
                />
              ))}
            </Autosave>
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <Button variant="primary" type="submit" wrap>
              {at(lang, "save")}
            </Button>
            <Button variant="quiet" type="submit" name="to" value="back" formNoValidate>
              {at(lang, "back")}
            </Button>
          </div>
          <details className="group mt-4 border-t border-line pt-1">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-lead font-semibold text-pri">
              {at(lang, "sections")}
              <Icon name="chevron" className="transition-transform group-open:rotate-90 motion-reduce:transition-none" />
            </summary>
            <ol>
              {sections.map((s) => (
                <li key={s.id}>
                  <Button variant="quiet" type="submit" name="to" value={s.id} wrap className="py-2 text-left" aria-current={s.id === current.id ? "step" : undefined}>
                    {/* One span, so a long title and its mark wrap as one sentence. */}
                    <span>
                      {s.title[lang]}
                      {lacking.has(s.id) ? <StatusText tone="warn"> ({at(lang, "missingMark")})</StatusText> : null}
                    </span>
                  </Button>
                </li>
              ))}
            </ol>
          </details>
          <div className="flex flex-col items-start">
            <Button variant="quiet" type="submit" name="to" value="check" wrap>
              {at(lang, "checkLink")}
            </Button>
            <Button variant="quiet" type="submit" name="to" value="choices" wrap>
              {at(lang, "changeChoices")}
            </Button>
          </div>
        </MarginRow>
      </form>
    </ApplyFrame>
  );
}
