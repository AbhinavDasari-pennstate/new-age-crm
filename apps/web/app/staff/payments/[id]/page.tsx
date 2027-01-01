import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { Notice } from "../../../../components/leads/notice";
import { Facts } from "../../../../components/payments/facts";
import { keepWhole } from "../../../../components/payments/keep-whole";
import { ReceiptSheet } from "../../../../components/payments/receipt-sheet";
import { PrintButton } from "../../../../components/portal/print-button";
import { Button } from "../../../../components/ui/button";
import { MarginHeading, MarginRow, PageHeader } from "../../../../components/ui/margin";
import { StatusText } from "../../../../components/ui/status-text";
import { baseConfig } from "../../../../lib/config";
import { fmtLong } from "../../../../lib/dates";
import type { Lang } from "../../../../lib/messages";
import { paidElsewhere, type Office, type PaymentDetail, type Receipt, type StaffPayment } from "../../../../lib/payments";
import { money, pay, type PayKey } from "../../../../lib/payments-copy";
import { CHECK_FORM, typed } from "../../../../lib/payments-server";
import { staffError } from "../../../../lib/payments-staff";
import { pt } from "../../../../lib/portal-copy";
import { api, requireStaff } from "../../../../lib/session-server";
import { StaffFrame, staffLang } from "../../../../lib/staff-frame";
import { TextareaField } from "../../../../lib/textarea-field";

export const dynamic = "force-dynamic";

type Who = { kind: string; roles?: string[] };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LINK = "inline-flex min-h-11 min-w-11 items-center font-semibold text-pri underline underline-offset-4";
const CHECK_ERRORS = ["own", "not_waiting", "already_paid", "changed", "bad_input", "aadhaar"];

// One payment as the database gives it to this reader: a team leader or counsellor gets no amount, method, receipt or settlement, and the page
// shows only what is there. The second check is offered only to somebody who may do it; whoever recorded the payment reads that somebody else must.
export default async function Payment({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string; error?: string }> }) {
  const session = await requireStaff();
  const lang = staffLang(session);
  const { id } = await params;
  const q = await searchParams;
  const who = await api<Who>(session, "whoami");
  const roles = who.kind === "staff" ? (who.roles ?? []) : [];
  const d: PaymentDetail = UUID.test(id) ? await api<PaymentDetail>(session, "get_payment", { p_id: id }) : { granted: false, code: "no_access" };
  const back = <a href="/staff/payments" className={LINK}>{pay(lang, "s_back")}</a>;
  const title = pay(lang, "s_paymentTitle");
  const done = q.done === "recorded" ? pay(lang, "s_recorded") : q.done === "approved" ? pay(lang, "s_approved") : q.done === "refused" ? pay(lang, "s_refusedDone") : q.done === "no_seat" ? pay(lang, "s_noSeatDone") : null;

  if (!d.granted) {
    // A closed record's money no longer opens once it is checked: say what was done, not that it cannot be shown.
    const checked = d.code === "no_access" && (q.done === "approved" || q.done === "refused" || q.done === "no_seat");
    return (
      <StaffFrame session={session} roles={roles} current="/staff/payments" title={title}>
        <PageHeader title={title} hideTitleOnPhone />
        <Notice done={checked ? done : null} />
        <MarginRow columnClassName="pt-2">
          {checked ? null : (
            <p role="status" className="text-lead">
              <StatusText tone="warn">{pay(lang, d.code === "mfa_required" ? "s_mfa" : "s_gone")}</StatusText>
            </p>
          )}
          {d.code === "mfa_required" ? <a href="/staff/mfa" className={LINK}>{pay(lang, "s_finish")}</a> : null}
          <p>{back}</p>
        </MarginRow>
      </StaffFrame>
    );
  }

  const { payment: p, office, gateway, refund } = d;
  const full = p.amount_paise !== undefined;
  // Money on its way back is not a paid fee: its receipt is shown again once the money is back, and says so.
  const receipt = full && p.receipt_number && p.state !== "returning" ? await api<Receipt>(session, "payment_receipt", { p_id: id }) : null;
  const kept = q.error ? typed<{ id: string; note: string }>((await cookies()).get(CHECK_FORM.cookie)?.value, baseConfig().sessionSecret, CHECK_FORM, session.sub) : {};
  const checkError = q.error && CHECK_ERRORS.includes(q.error) ? pay(lang, `s_chk_${q.error}` as PayKey) : null;
  const noteError = q.error === "bad_input" || q.error === "aadhaar" ? (checkError ?? undefined) : undefined;
  const otherError = q.error && !noteError ? (checkError ?? staffError(lang, q.error)) : null;

  const lines: [string, ReactNode][] = [
    [pay(lang, "s_who"), p.application_number === null ? pay(lang, "s_closedName") : keepWhole(`${p.name}, ${p.application_number}`, p.application_number)],
    [pay(lang, "s_item"), pt(lang, p.purpose)],
  ];
  if (p.amount_paise !== undefined) lines.push([pay(lang, "s_amount"), <b key="a" className="font-semibold">{money(p.amount_paise, lang)}</b>]);
  // Office money is returned by a person: nothing sends it.
  const byHand = !!refund?.by_hand && refund.status !== "processed";
  lines.push([pay(lang, "s_state"), pay(lang, p.state === "returning" && byHand ? "s_state_byHand" : (`s_state_${p.state}` as PayKey))]);
  if (p.method) lines.push([pay(lang, "s_how"), pay(lang, `method_${p.method}` as PayKey)]);
  // An office payment's day is the day it was entered, not the draft's own date.
  lines.push(p.paid_at ? [pay(lang, "s_paidOn"), fmtLong(p.paid_at, lang)] : [pay(lang, p.channel === "office" ? "s_recordedOn" : "s_madeOn"), fmtLong(p.made_at, lang)]);
  if (p.receipt_number) lines.push([pay(lang, "s_receipt"), p.receipt_number]);
  if (p.settled_at) lines.push([pay(lang, "s_settledOn"), fmtLong(p.settled_at, lang)]);

  // With the fee already paid, an approval can only be refused by the database, so it is not offered.
  const refuseOnly = d.can_check && paidElsewhere(d.others, q.error);

  return (
    <StaffFrame session={session} roles={roles} current="/staff/payments" title={title}>
      <PageHeader title={title} hideTitleOnPhone />
      <Notice done={done} error={otherError} />
      <MarginHeading>{pay(lang, "s_details")}</MarginHeading>
      <MarginRow>
        <Facts lines={lines} />
      </MarginRow>

      {d.can_check ? (
        <>
          <MarginHeading>{pay(lang, "s_second")}</MarginHeading>
          <MarginRow columnClassName="pb-3">
            <form method="post" action="/staff/payments/action" className="grid gap-3 sm:max-w-md">
              <input type="hidden" name="intent" value="check" />
              <input type="hidden" name="payment_id" value={p.id} />
              {refuseOnly ? (
                // The answer to an approval already says it at the top of the page.
                q.error === "already_paid" ? null : <p className="text-lead">{pay(lang, "s_chk_already_paid")}</p>
              ) : office && p.method ? <p className="text-lead">{vouch(lang, p, office)}</p> : null}
              <TextareaField label={pay(lang, "s_checkNote")} name="note" maxLength={300} defaultValue={kept.id === p.id ? (kept.note ?? "") : ""} error={noteError} />
              <div className="flex flex-wrap gap-3">
                {refuseOnly ? null : <Button type="submit" name="ok" value="1" variant="primary">{pay(lang, "s_approve")}</Button>}
                <Button type="submit" name="ok" value="0">{pay(lang, "s_refuse")}</Button>
              </div>
            </form>
          </MarginRow>
        </>
      ) : p.state === "to_check" ? (
        <MarginRow columnClassName="pt-3">
          {/* Only a person who holds the check gets the office facts and may not check: they are the one who recorded it. */}
          <p role="status" className="text-lead">
            <StatusText tone="warn">{pay(lang, office && roles.some((r) => r === "ACC" || r === "DIR") ? "s_own" : "s_waitsCheck")}</StatusText>
          </p>
        </MarginRow>
      ) : null}

      {d.can_record ? (
        <MarginRow>
          <form method="post" action="/staff/payments/action">
            <input type="hidden" name="intent" value="find" />
            <input type="hidden" name="number" value={p.application_number ?? ""} />
            <Button type="submit" variant="quiet">{pay(lang, "s_record")}</Button>
          </form>
        </MarginRow>
      ) : null}

      {office ? (
        <>
          <MarginHeading>{pay(lang, "s_officeFacts")}</MarginHeading>
          <MarginRow>
            <Facts lines={officeLines(lang, office)} />
          </MarginRow>
        </>
      ) : null}

      {refund ? (
        <>
          <MarginHeading>{pay(lang, "s_refund")}</MarginHeading>
          <MarginRow>
            <p className="py-2 text-lead">
              {byHand
                ? pay(lang, "s_refundByHand", { amount: money(refund.amount_paise, lang), day: fmtLong(refund.requested_at, lang) })
                : pay(lang, "s_refundOf", { amount: money(refund.amount_paise, lang), state: pay(lang, `s_refund_${refund.status}` as PayKey), day: fmtLong(refund.requested_at, lang) })}
              {refund.processed_at ? `. ${pay(lang, "s_refund_processed")}: ${fmtLong(refund.processed_at, lang)}` : ""}
            </p>
            {refund.reason ? <p className="text-body">{pay(lang, `s_why_${refund.reason}`)}</p> : null}
            {byHand ? <p className="pb-2 text-body">{pay(lang, "s_byHand")}</p> : null}
          </MarginRow>
        </>
      ) : null}

      {gateway?.order_id ? (
        <>
          <MarginHeading>{pay(lang, "s_gateway")}</MarginHeading>
          <MarginRow>
            <Facts lines={[[pay(lang, "s_orderId"), gateway.order_id], ...(gateway.payment_id ? ([[pay(lang, "s_paymentId"), gateway.payment_id]] as [string, ReactNode][]) : [])]} />
          </MarginRow>
        </>
      ) : null}

      {d.others.length ? (
        <>
          <MarginHeading>{pay(lang, "s_others")}</MarginHeading>
          {d.others.map((o) => (
            <MarginRow key={o.id} columnClassName="border-t border-line">
              <a href={`/staff/payments/${o.id}`} className={`${LINK} gap-x-3`}>
                {fmtLong(o.paid_at ?? o.made_at, lang)}, {pay(lang, o.state === "returning" && o.channel === "office" ? "s_state_byHand" : (`s_state_${o.state}` as PayKey))}
                {o.amount_paise === undefined ? "" : `, ${money(o.amount_paise, lang)}`}
              </a>
            </MarginRow>
          ))}
        </>
      ) : null}

      {receipt?.granted ? (
        <>
          <ReceiptSheet r={receipt} lang={lang} section />
          <MarginRow columnClassName="pt-3">
            <PrintButton label={pay(lang, "print")} />
          </MarginRow>
        </>
      ) : null}
      <MarginRow columnClassName="pt-3 pb-4">{back}</MarginRow>
    </StaffFrame>
  );
}

// What the second person vouches for, in one sentence, from what the first wrote down. A closed record names no application, so nobody can vouch
// for which one the money is for.
function vouch(lang: Lang, p: StaffPayment, o: Office): string {
  const closed = p.application_number === null && p.method !== "waiver" ? "_closed" : "";
  return pay(lang, `s_vouch_${p.method}${closed}` as PayKey, {
    reference: o.reference ?? "", bank: o.bank ?? "", day: o.received_on ? fmtLong(o.received_on, lang) : "", amount: money(p.amount_paise ?? 0, lang),
  });
}

function officeLines(lang: Lang, o: Office): [string, ReactNode][] {
  const by = (name: string | null, at: string | null): string => pay(lang, "s_byAt", { name: name ?? "", day: at ? fmtLong(at, lang) : "" });
  const out: [string, ReactNode][] = [];
  if (o.reference) out.push([pay(lang, "s_reference"), o.reference]);
  if (o.bank) out.push([pay(lang, "s_bank"), o.bank]);
  if (o.received_on) out.push([pay(lang, "s_received"), fmtLong(o.received_on, lang)]);
  if (o.note) out.push([pay(lang, "s_note"), o.note]);
  out.push([pay(lang, "s_recordedBy"), by(o.recorded_by, o.recorded_at)]);
  if (o.checked_at) out.push([pay(lang, "s_checkedBy"), by(o.checked_by, o.checked_at)]);
  if (o.check_note) out.push([pay(lang, "s_checkNoteShown"), o.check_note]);
  return out;
}
