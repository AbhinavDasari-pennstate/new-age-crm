import { documentsRuntime } from "@newage/core/documents";
import { DOCUMENT_TYPES, type DocumentType } from "@newage/core/documents-client";
import { FIELD_WORDS, OPTION_WORDS } from "@newage/core/forms";
import { redirect } from "next/navigation";
import { Notice } from "../../../../components/leads/notice";
import { FileView } from "../../../../components/scrutiny/file-view";
import { LetterKeys } from "../../../../components/scrutiny/letter-keys";
import { Button } from "../../../../components/ui/button";
import { MarginNote, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { StatusText } from "../../../../components/ui/status-text";
import { fmtCount } from "../../../../lib/count";
import { fmtDate, fmtDM } from "../../../../lib/dates";
import { copy as documentsCopy } from "../../../../lib/documents-copy";
import type { Lang } from "../../../../lib/messages";
import { askable, firstToCheck, HIDDEN, nextToCheck, openTyped, REJECTION_CODES, toTick, UUID, type Entry, type Page, type Queue, type Written } from "../../../../lib/scrutiny";
import { noticeLines, reasonName, sentLine, st } from "../../../../lib/scrutiny-copy";
import { SelectField } from "../../../../lib/select-field";
import { aalOf, api, requireStaff } from "../../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";
import { TextareaField } from "../../../../lib/textarea-field";

export const dynamic = "force-dynamic";

// One application, one file at a time, and what the applicant wrote about it. The address holds the application and the
// document's type and nothing about the person. The database is asked once for each page shown, and writes that down.

type Who = { kind: string; roles?: string[] };
type Q = Record<string, string | string[] | undefined>;
const LINK = "inline-flex min-h-11 min-w-11 items-center font-semibold text-pri underline underline-offset-4";
const ACTION = "/staff/scrutiny/action";
const IN_QUEUE = ["fee_paid", "under_scrutiny"];

const isType = (v: string): v is DocumentType => (DOCUMENT_TYPES as readonly string[]).includes(v);

export default async function ScrutinyApplication({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Q> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const t = st(lang);
  const names = documentsCopy(lang).names;
  const nameOf = (type: string): string => (isType(type) ? names[type] : type);
  const { id } = await params;
  const q = await searchParams;
  const one = (k: string): string => (typeof q[k] === "string" ? (q[k] as string) : "");
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];

  const refusal = (code: string) => (
    <StaffFrame session={session} roles={roles} current="/staff/scrutiny" title={t("navShort")}>
      <PageHeader title={t("title")} hideTitleOnPhone />
      <MarginRow columnClassName="pt-2">
        <p role="status" className="text-lead">
          <StatusText tone="warn">{t(code === "mfa_required" ? "unfinished" : code === "closed" ? "closed" : "notYours")}</StatusText>
        </p>
        <a href={code === "mfa_required" ? "/staff/mfa" : "/staff/scrutiny"} className={LINK}>{t(code === "mfa_required" ? "finishStep" : "back")}</a>
      </MarginRow>
    </StaffFrame>
  );
  if (aalOf(session) !== "aal2") return refusal("mfa_required");
  if (!UUID.test(id)) return refusal("no_access");

  const asked = one("doc");
  const wanted = isType(asked) ? asked : null;
  const page = await api<Page>(session, "scrutiny_application", { p_application_id: id, p_doc_type: wanted });
  if (!page.granted) return refusal(page.code);
  const { header, documents } = page;
  // With no document in the address, the first file waiting for a decision is opened.
  if (!wanted) {
    const first = firstToCheck(documents);
    if (first) {
      const keep = new URLSearchParams(Object.entries(q).flatMap(([k, v]) => (typeof v === "string" && k !== "doc" ? [[k, v]] : [])));
      keep.set("doc", first);
      redirect(`/staff/scrutiny/${id}?${keep}`);
    }
  }
  const entry = wanted ? (documents.find((d) => d.type === wanted) ?? null) : null;
  const inQueue = IN_QUEUE.includes(header.status);
  const written = entry && page.typed ? await openTyped(header.lead_id, entry.type, page.typed) : [];

  const queue = await api<Queue>(session, "scrutiny_queue", { p_filters: {}, p_limit: 200 });
  const rows = queue.granted ? queue.rows : [];
  const at = rows.findIndex((r) => r.id === id);
  const nextApplication = (rows[at + 1] && at >= 0 ? rows[at + 1] : rows.find((r) => r.id !== id))?.id ?? null;
  const since = rows[at]?.since;

  const lines = noticeLines(lang, one);
  const changed = one("error") === "changed" ? changedLine(lang, entry) : null;
  const name = [header.first_name, header.last_name].filter(Boolean).join(" ") || t("noName");
  const sub = [
    header.application_number ?? t("noNumber"),
    header.programmes.map((p) => p.name[lang]).join(", "),
    header.quota ? t("quotaOf", { quota: OPTION_WORDS.quota![header.quota]?.[lang] ?? header.quota }) : "",
    header.minor ? t("under18") : "",
  ].filter(Boolean).join(", ");

  const file = entry?.document ?? null;
  const nextDoc = entry ? nextToCheck(documents, entry.type) : null;
  const nothingToCheck = firstToCheck(documents) === null;
  const toAsk = inQueue && nothingToCheck ? documents.filter(askable) : [];
  const complete = inQueue && page.can_finish;
  // Without a file store nobody can open a file, so nobody may decide on it. Asking for one still works.
  const store = documentsRuntime(process.env) !== null;
  const canVerify = Boolean(store && file && file.verification_status !== "verified" && (inQueue || header.status === "docs_verified"));
  const canReject = Boolean(store && file && file.verification_status !== "rejected" && (inQueue || header.status === "docs_verified"));
  const primary = canVerify && file?.verification_status === "pending" ? "verify" : complete ? "complete" : "ask";
  const rejectError = ["reason", "words", "aadhaar"].includes(one("error")) ? one("error") : "";
  const hidden = (intent: string, doc?: string) => (
    <>
      <input type="hidden" name="intent" value={intent} />
      <input type="hidden" name="application_id" value={header.id} />
      {doc ? <input type="hidden" name="doc" value={doc} /> : null}
    </>
  );
  const seen = (intent: "verify" | "reject") =>
    entry && file ? (
      <>
        {hidden(intent, entry.type)}
        {header.status === "docs_verified" ? <input type="hidden" name="was" value="docs_verified" /> : null}
        <input type="hidden" name="document_id" value={file.id} />
        <input type="hidden" name="expected" value={file.verification_status} />
        <input type="hidden" name="next" value={nextDoc ?? ""} />
      </>
    ) : null;

  return (
    <StaffFrame session={session} roles={roles} current="/staff/scrutiny" title={name}>
      <PageHeader title={name} sub={<span className="font-sans break-words">{sub}</span>} margin={since ? <MarginNote strong={fmtDM(since, lang)} /> : undefined} hideTitleOnPhone />
      <Notice done={lines.done} error={changed ?? lines.error} className="pb-2" />

      <MarginRow columnClassName="pt-3 pb-3 border-t border-line">
        {/* Focus lands here after every action, so a press of Enter can decide nothing by accident. */}
        <h2 id="doc-heading" tabIndex={-1} autoFocus className="flex w-fit scroll-mt-4 flex-wrap items-baseline gap-x-2 font-serif text-section font-semibold text-pri">
          {entry ? nameOf(entry.type) : t("whatNext")}
          {entry ? <span className="font-sans text-small font-normal text-mut">{stateWords(lang, entry)}</span> : null}
        </h2>
      </MarginRow>

      <MarginRow columnClassName={entry ? "grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]" : "grid max-w-2xl grid-cols-[minmax(0,1fr)] gap-6"}>
        {entry ? (
          <section aria-label={t("file")} className="flex min-w-0 flex-col lg:sticky lg:top-3 lg:self-start">
            {file ? (
              <>
                {store ? (
                  <FileView key={file.id} src={`/staff/scrutiny/file/${file.id}`} image={file.content_type.startsWith("image/")} title={t("fileTitle", { name: nameOf(entry.type) })} failed={t("cannotShow")} />
                ) : (
                  <p role="status" className="py-4 text-warn">{t("noStore")}</p>
                )}
                {file.source === "digilocker" ? <p className="mt-2 text-ok">{file.issuer ? t("issuer", { issuer: file.issuer }) : t("issuerPlain")}</p> : null}
                {entry.newer ? <p className="mt-1 text-warn">{t("newerToo")}</p> : null}
                {store ? <a href={`/staff/scrutiny/file/${file.id}`} target="_blank" rel="noopener noreferrer" className={`${LINK} self-start max-md:order-first`}>{t("openAlone")}</a> : null}
              </>
            ) : (
              <p className="rounded-na border border-line bg-paper px-4 py-6 text-mut">{t(entry.newer ? "scanning" : "nothingSent")}</p>
            )}
          </section>
        ) : null}

        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-5">
          <nav aria-label={t("documents")}>
            <ul className={entry ? "border-b border-line" : ""}>
              {documents.map((d) => (
                <li key={d.type} className="border-t border-line">
                  <a href={`/staff/scrutiny/${header.id}?doc=${d.type}`} aria-current={d.type === entry?.type ? "true" : undefined} className="flex min-h-11 flex-wrap items-center gap-x-2 py-2 hover:underline">
                    <span className={d.type === entry?.type ? "font-semibold text-pri" : "font-semibold"}>{nameOf(d.type)}</span>
                    <span className={`text-note ${d.document?.verification_status === "rejected" ? "text-hot" : "text-mut"}`}>{stateWords(lang, d)}</span>
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          {entry ? (
            <section aria-labelledby="written-heading">
              <h3 id="written-heading" className="font-serif text-name font-semibold">{t("written")}</h3>
              <dl className="mt-1 grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-3 gap-y-1 break-words">
                <dt className="text-mut">{t("nameLabel")}</dt>
                <dd>{name}</dd>
                <dt className="text-mut">{t("dobLabel")}</dt>
                <dd>{header.date_of_birth ? fmtDate(header.date_of_birth, lang) : t("notWritten")}</dd>
                {written.map((w) => (
                  <Value key={w.key} w={w} lang={lang} />
                ))}
              </dl>
            </section>
          ) : null}

          {file?.decided_at && file.verification_status !== "pending" ? (
            <p className="text-mut">
              {t("decidedBy", { what: file.verification_status === "verified" ? t("stateVerified") : t("stateRejected", { reason: reasonName(lang, file.rejection_code ?? "other") }), name: file.decided_by_name ?? t("someone"), date: fmtDate(file.decided_at, lang) })}
              {file.rejection_reason ? <span className="block break-words">{file.rejection_reason}</span> : null}
            </p>
          ) : null}

          {header.status === "docs_verified" ? <p className="text-warn">{t("reopened")}</p> : null}

          {entry && (canVerify || canReject) ? (
            <div aria-label={t("decide")} role="group" className="flex flex-wrap items-start gap-3">
              {canVerify ? (
                <form method="post" action={ACTION} className="flex items-center gap-2">
                  {seen("verify")}
                  <Button type="submit" variant={primary === "verify" ? "primary" : "secondary"} data-key="v" aria-keyshortcuts="V">
                    {t("verify")}
                    <Key letter="V" />
                  </Button>
                </form>
              ) : null}
              {canReject ? (
                <details data-reject open={rejectError !== ""} className="group min-w-0 open:w-full">
                  <summary data-key="r" aria-keyshortcuts="R" className="inline-flex h-12 min-w-11 cursor-pointer list-none items-center justify-center gap-2 rounded-na border border-line2 bg-paper px-[18px] text-control font-semibold hover-edge md:h-11 md:px-3.5 md:text-small">
                    {t("reject")}
                    <Key letter="R" />
                  </summary>
                  <form method="post" action={ACTION} className="mt-3 hidden gap-3 group-open:grid">
                    {seen("reject")}
                    <SelectField label={t("reason")} name="reason" required defaultValue={one("reason")} error={rejectError === "reason" ? t("errReason") : undefined}>
                      <option value="">{t("chooseReason")}</option>
                      {REJECTION_CODES.map((code) => (
                        <option key={code} value={code}>{reasonName(lang, code)}</option>
                      ))}
                    </SelectField>
                    <TextareaField label={t("words")} name="note" maxLength={200} rows={2} hint={t("wordsHint")} error={rejectError === "words" ? t("errWords") : rejectError === "aadhaar" ? t("errAadhaar") : undefined} />
                    <div>
                      <Button type="submit" variant="primary">{t("confirmReject")}</Button>
                    </div>
                  </form>
                </details>
              ) : null}
            </div>
          ) : null}

          {entry?.deficiency ? (
            <div className="border-t border-line pt-3">
              <p>{t("askedLine", { date: fmtDate(entry.deficiency.raised_at, lang), reason: reasonName(lang, entry.deficiency.reason_code) })}</p>
              <p className="text-mut">{sentLine(lang, entry.deficiency.message, entry.deficiency.code)}</p>
              {inQueue ? (
                <form method="post" action={ACTION}>
                  {hidden("drop", entry.type)}
                  <Button type="submit" variant="quiet">{t("drop")}</Button>
                </form>
              ) : null}
            </div>
          ) : null}

          {toAsk.length > 0 ? (
            <form method="post" action={ACTION} className="border-t border-line pt-3">
              {hidden("ask")}
              <fieldset>
                <legend className="font-serif text-name font-semibold">{t("askHeading")}</legend>
                {toAsk.map((d) => (
                  <label key={d.type} className="flex min-h-11 cursor-pointer items-center gap-3 py-2">
                    <input type="checkbox" name="types" value={d.type} defaultChecked={toTick(d)} className="size-5 flex-none accent-[var(--na-pri)]" />
                    <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 break-words">
                      {nameOf(d.type)}
                      <span className="text-note text-mut">{d.document ? reasonName(lang, d.document.rejection_code ?? "other") : t(d.mandatory ? "stateNotSent" : "stateNotSentOptional")}</span>
                      {/* Asked, and no message went: why, beside the tick that asks again. */}
                      {d.deficiency && (d.deficiency.message === "none" || d.deficiency.message === "failed") ? <span className="basis-full text-note text-mut">{sentLine(lang, d.deficiency.message, d.deficiency.code)}</span> : null}
                    </span>
                  </label>
                ))}
              </fieldset>
              <div className="mt-2 flex items-center gap-2">
                <Button type="submit" variant={primary === "ask" ? "primary" : "secondary"} data-key="a" aria-keyshortcuts="A">
                    {t("ask")}
                    <Key letter="A" />
                  </Button>
              </div>
            </form>
          ) : null}

          {complete ? (
            <form method="post" action={ACTION} className="border-t border-line pt-3">
              {hidden("finish")}
              <p className="mb-2 font-serif text-name font-semibold">{t("completeHeading")}</p>
              <div className="flex items-center gap-2">
                <Button type="submit" variant={primary === "complete" ? "primary" : "secondary"} data-key="c" aria-keyshortcuts="C">
                    {t("complete")}
                    <Key letter="C" />
                  </Button>
              </div>
            </form>
          ) : null}

          {inQueue && nothingToCheck && !complete && toAsk.length === 0 ? (
            <p className="text-mut">{t(documents.some((d) => d.deficiency) ? "waitingHere" : "waitingScan")}</p>
          ) : null}

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-line pt-2">
            {nextApplication ? (
              <span className="flex items-center gap-2 text-mut">
                <a href={`/staff/scrutiny/${nextApplication}`} data-key="n" aria-keyshortcuts="N" className={LINK}>{t("nextApp")}</a>
                <Key letter="N" />
              </span>
            ) : null}
            <a href="/staff/scrutiny" className={LINK}>{t("back")}</a>
          </div>
          <LetterKeys on={t("keysOn")} off={t("keysOff")} hint={t("keysHint")} />
        </div>
      </MarginRow>
    </StaffFrame>
  );
}

/** The letter shown in a button or beside a link, while letter keys are on (never without JavaScript) and there is a keyboard to press it on. */
function Key({ letter }: { letter: string }) {
  return <kbd aria-hidden="true" className="hidden font-sans text-note font-normal md:[html[data-letter-keys=on]_&]:inline">{letter}</kbd>;
}

function Value({ w, lang }: { w: Written; lang: Lang }) {
  const t = st(lang);
  const plain = w.value === null || w.value === HIDDEN || w.value === "unreadable";
  const text =
    w.value === null ? t("notWritten")
    : w.value === HIDDEN ? t("onlyScrutiny")
    : w.value === "unreadable" ? t("unreadable")
    : w.key === "category" ? (OPTION_WORDS.category![w.value]?.[lang] ?? w.value)
    : w.key === "family_income" && /^\d+$/.test(w.value) ? `₹ ${fmtCount(Number(w.value))}`
    : w.value;
  return (
    <>
      <dt className="text-mut">{FIELD_WORDS[w.key]?.label[lang] ?? w.key}</dt>
      <dd className={plain ? "text-mut" : ""}>{text}</dd>
    </>
  );
}

/** What a document stands at, in words. */
function stateWords(lang: Lang, d: Entry): string {
  const t = st(lang);
  const file = d.document;
  const now =
    file?.verification_status === "pending" ? t("stateToCheck")
    : file?.verification_status === "verified" ? t("stateVerified")
    : file ? t("stateRejected", { reason: reasonName(lang, file.rejection_code ?? "other") })
    : d.deficiency ? t("stateAsked")
    : d.newer ? t("stateScanning")
    : t(d.mandatory ? "stateNotSent" : "stateNotSentOptional");
  return [now, file && d.deficiency ? t("stateAsked") : "", file && d.newer ? t("stateScanning") : ""].filter(Boolean).join(", ");
}

/** A decision the database refused because the file was no longer as the officer saw it: who or what changed it. */
function changedLine(lang: Lang, entry: Entry | null): string {
  const t = st(lang);
  const file = entry?.document;
  if (!file) return t("errChangedGone");
  if (file.verification_status === "pending") return t("errChangedNew");
  return t("errChangedDecided", { who: file.decided_by_name ?? t("someone"), what: t(file.verification_status === "verified" ? "verbVerified" : "verbRejected") });
}
