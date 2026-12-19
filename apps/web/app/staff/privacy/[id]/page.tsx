import { notFound } from "next/navigation";
import { Notice } from "../../../../components/leads/notice";
import { Pick, TextArea, TextBox } from "../../../../components/leads/field";
import { DpoContact } from "../../../../components/privacy/dpo-contact";
import { Button } from "../../../../components/ui/button";
import { MarginHeading, MarginNote, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { StatusText } from "../../../../components/ui/status-text";
import { fmtDate, fmtDM } from "../../../../lib/dates";
import { privacyRequests } from "../../../../lib/privacy-api";
import { kindName, OUTCOMES_BY_KIND, outcomeName, pcopy, privacyDone, privacyError, statusName } from "../../../../lib/privacy-copy";
import { openRequestText } from "../../../../lib/privacy-crypto";
import { api, requireStaff } from "../../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// One request: what the person asked, what to do about it, and the reply. The words are sealed in the database; they are opened here
// under the profile's own id, and only for a person the database let read the request.
export default async function RequestPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string; error?: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const session = await requireStaff();
  const lang = staffLang(session);
  const t = pcopy(lang);
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const row = (await privacyRequests(session)).find((r) => r.id === id);
  if (!row) notFound();
  const [said, reply] = await Promise.all([openRequestText(row.lead_id, row.details_enc), openRequestText(row.lead_id, row.response_enc)]);
  const open = row.status === "open";
  const outcomes = OUTCOMES_BY_KIND[row.kind] ?? [];
  const hidden = (
    <>
      <input type="hidden" name="request" value={row.id} />
    </>
  );
  const line = (label: string, value: string) => (
    <p className="py-0.5 text-lead">
      <span className="text-mut">{label}: </span>
      <b className="font-semibold">{value}</b>
    </p>
  );

  return (
    <StaffFrame session={session} roles={roles} current="/staff/privacy" title={kindName(row.kind, lang)}>
      <PageHeader title={kindName(row.kind, lang)} sub={row.enquiry_ref} hideTitleOnPhone actions={<Button variant="quiet" asChild><a href="/staff/privacy">{t("backToRequests")}</a></Button>} />
      <Notice done={privacyDone(q.done, lang)} error={privacyError(q.error, lang)} />
      <MarginRow margin={<MarginNote strong={fmtDM(row.received_at, lang)}>{t("received")}</MarginNote>} marginClassName="pt-1" columnClassName="pb-2">
        {line(t("colStatus"), statusName(row.status, lang) + (outcomeName(row.outcome, lang) ? `, ${outcomeName(row.outcome, lang)}` : ""))}
        {line(t("dueBy"), fmtDate(row.due_at, lang))}
        {line(t("raisedBy"), row.raised_by === "dpo" ? t("viaDpo") : t("viaPortal"))}
      </MarginRow>
      <MarginHeading>{t("whatTheySaid")}</MarginHeading>
      <MarginRow columnClassName="pb-2">
        <p className="whitespace-pre-line text-lead" data-testid="request-text">{said ?? <span className="text-mut">{t("noText")}</span>}</p>
      </MarginRow>
      {reply ? (
        <>
          <MarginHeading>{t("response")}</MarginHeading>
          <MarginRow columnClassName="pb-2">
            <p className="whitespace-pre-line text-lead" data-testid="request-reply">{reply}</p>
          </MarginRow>
        </>
      ) : null}

      {row.kind === "erasure" && row.status === "awaiting_second" ? (
        <MarginRow columnClassName="pb-3">
          <p className="text-lead"><StatusText tone="warn">{t("erasureWaiting")}</StatusText></p>
        </MarginRow>
      ) : null}
      {row.kind === "erasure" && row.status === "approved" ? (
        <MarginRow columnClassName="pb-3">
          <p className="text-lead"><StatusText tone="ok">{t("erasureRestricted")}</StatusText></p>
        </MarginRow>
      ) : null}

      {open && row.kind === "access" ? (
        <>
          <MarginHeading>{t("exportTitle")}</MarginHeading>
          <MarginRow columnClassName="pb-3">
            <p className="mb-2 text-body text-mut">{t("exportLede")}</p>
            <form method="post" action="/staff/privacy/export">
              {hidden}
              <input type="hidden" name="lead" value={row.lead_id} />
              <Button variant="secondary" type="submit">{t("exportButton")}</Button>
            </form>
          </MarginRow>
        </>
      ) : null}

      {open && row.kind === "correction" ? (
        <>
          <MarginHeading>{t("correctTitle")}</MarginHeading>
          <MarginRow columnClassName="pb-3">
            <p className="mb-2 text-body text-mut">{t("correctLede")}</p>
            <form method="post" action="/staff/privacy/action" className="grid max-w-md gap-3">
              <input type="hidden" name="intent" value="correct" />
              {hidden}
              <TextBox name="first_name" label={t("fFirst")} maxLength={80} />
              <TextBox name="last_name" label={t("fLast")} maxLength={80} />
              <TextBox name="state" label={t("fState")} maxLength={80} />
              <TextBox name="city" label={t("fCity")} maxLength={80} />
              <TextArea name="reply" label={t("replyLabel")} hint={t("replyHint")} maxLength={4000} />
              <div>
                <Button variant="primary" type="submit" wrap>{t("applyCorrection")}</Button>
              </div>
            </form>
          </MarginRow>
        </>
      ) : null}

      {open && row.kind === "erasure" ? (
        <>
          <MarginHeading>{t("erasureTitle")}</MarginHeading>
          <MarginRow columnClassName="pb-3">
            <p className="mb-2 text-body text-mut">{t("erasureLede")}</p>
            <form method="post" action="/staff/privacy/action">
              <input type="hidden" name="intent" value="submit_erasure" />
              {hidden}
              <Button variant="primary" type="submit" wrap>{t("submitErasure")}</Button>
            </form>
          </MarginRow>
        </>
      ) : null}

      {open ? (
        <>
          <MarginHeading>{t("yourReply")}</MarginHeading>
          <MarginRow columnClassName="pb-3">
            <form method="post" action="/staff/privacy/action" className="grid max-w-md gap-3">
              <input type="hidden" name="intent" value="respond" />
              {hidden}
              <Pick name="outcome" label={t("outcomeLabel")} defaultValue={outcomes[0]}>
                {outcomes.map((o) => (
                  <option key={o} value={o}>{outcomeName(o, lang)}</option>
                ))}
              </Pick>
              <TextArea name="reply" label={t("replyLabel")} hint={t("replyHint")} maxLength={4000} />
              <div>
                <Button variant="secondary" type="submit" wrap>{row.kind === "erasure" ? t("refuseErasure") : t("sendReply")}</Button>
              </div>
            </form>
          </MarginRow>
        </>
      ) : null}

      {row.kind === "erasure" ? (
        <>
          <MarginHeading>{t("holdTitle")}</MarginHeading>
          <MarginRow columnClassName="pb-3">
            <p className="mb-2 text-body text-mut">{t("holdOn")}</p>
            <div className="flex flex-wrap gap-2">
              {(["hold", "lift"] as const).map((intent) => (
                <form key={intent} method="post" action="/staff/privacy/action">
                  <input type="hidden" name="intent" value={intent} />
                  {hidden}
                  <input type="hidden" name="lead" value={row.lead_id} />
                  <Button variant="secondary" type="submit" wrap>{intent === "hold" ? t("holdSet") : t("holdLift")}</Button>
                </form>
              ))}
            </div>
          </MarginRow>
        </>
      ) : null}
      <DpoContact lang={lang} />
    </StaffFrame>
  );
}
