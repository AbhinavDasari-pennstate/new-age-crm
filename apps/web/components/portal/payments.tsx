import type { ReactNode } from "react";
import type { Admissions } from "../../lib/config";
import { fmtLong } from "../../lib/dates";
import { withQuery } from "../../lib/http";
import type { Lang } from "../../lib/messages";
import { AdmissionsLinks } from "../../lib/page-bits";
import { byOffice, type Due, type MyPayments, type Paid } from "../../lib/payments";
import { money, pay, type PayKey } from "../../lib/payments-copy";
import { pt } from "../../lib/portal-copy";
import { keepWhole } from "../payments/keep-whole";
import { Button } from "../ui/button";
import { MarginRow } from "../ui/margin";
import { StatusText } from "../ui/status-text";
import { DayNote } from "./day-note";

// What is due, what waits to be confirmed and the payments made, for the payments page and for a linked parent's view (blueprint 7.34).
// A fee that is waited for is not listed as due and has no button, and its payment is not listed again among those made.
const link = "inline-flex min-h-11 min-w-11 items-center font-semibold text-pri underline underline-offset-4";

type Shared = { lang: Lang; online: boolean; admissions: Admissions | null; /** Kept across the payment form, so that a parent comes back to the same child. */ child?: string | undefined; heading: (text: string) => ReactNode };

const ofApplication = (lang: Lang, number: string) => <p className="text-body text-mut">{keepWhole(pay(lang, "applicationNo", { number }), number)}</p>;
const feeOf = (f: { application_number: string; purpose: Due["purpose"] }): string => `${f.application_number} ${f.purpose}`;

function HowPaid({ lang, method }: { lang: Lang; method: string | null }) {
  return method && method !== "waiver" ? <p className="text-body text-mut">{pay(lang, "how", { method: pay(lang, methodKey(method)) })}</p> : null;
}

function What({ lang, purpose, paise }: { lang: Lang; purpose: Due["purpose"]; paise: number }) {
  return (
    <p className="text-lead">
      {pt(lang, purpose)} <span className="font-semibold tabular-nums">{money(paise, lang)}</span>
    </p>
  );
}

function DueRow({ d, methods = [], lang, online, admissions, child }: { d: Due; methods?: string[] } & Omit<Shared, "heading">) {
  const ask = (text: string) => (
    <>
      <p className="mt-1 text-body text-mut">{text}</p>
      <AdmissionsLinks contact={admissions} />
    </>
  );
  const amount = money(d.amount_paise, lang);
  return (
    <MarginRow>
      <div className="py-2">
        <What lang={lang} purpose={d.purpose} paise={d.amount_paise} />
        {ofApplication(lang, d.application_number)}
        {methods.map((m) => <HowPaid key={m} lang={lang} method={m} />)}
        {d.waiting ? (
          <p className="mt-1 text-lead">{pay(lang, d.waiting === "office" ? "officeDue" : "confirmingDue")}</p>
        ) : d.code === "expired" ? (
          ask(pay(lang, "expired"))
        ) : (
          <>
            {d.due_at ? <p className="text-body text-mut">{pt(lang, "dueBy", { date: fmtLong(d.due_at, lang) })}</p> : null}
            {d.code === "answer_first" ? (
              ask(pay(lang, "answerFirst"))
            ) : online ? (
              <form method="post" action="/api/v1/payments/start" className="mt-2">
                <input type="hidden" name="app" value={d.application_id} />
                <input type="hidden" name="purpose" value={d.purpose} />
                <input type="hidden" name="lang" value={lang} />
                {child ? <input type="hidden" name="child" value={child} /> : null}
                <Button variant="primary" type="submit" wrap aria-label={`${pay(lang, "pay", { amount })}: ${pt(lang, d.purpose)}, ${d.application_number}`}>
                  {pay(lang, "pay", { amount })}
                </Button>
              </form>
            ) : (
              ask(pt(lang, "askToPay"))
            )}
          </>
        )}
      </div>
    </MarginRow>
  );
}

function stateKey(p: Paid): PayKey {
  if (p.state === "checking") return byOffice(p.method) ? "state_office" : "state_confirming";
  if (p.state === "no_seat") return `state_no_seat${p.on_waitlist ? "_waiting" : ""}${byOffice(p.method) ? "_office" : ""}` as PayKey;
  if (p.state === "refunding" && byOffice(p.method)) return "returningOffice";
  return `state_${p.state}`;
}
const partKey = (p: Paid): PayKey => (byOffice(p.method) ? "part_office" : p.part_returned ? "part_returned" : "part");
const methodKey = (method: string): PayKey => `method_${method}` as PayKey;

function PaidRow({ p, lang }: { p: Paid; lang: Lang }) {
  return (
    <MarginRow margin={p.paid_at ? <DayNote at={p.paid_at} lang={lang} /> : null} marginClassName="pt-[9px]">
      <div className="py-2">
        <What lang={lang} purpose={p.purpose} paise={p.amount_paise} />
        {ofApplication(lang, p.application_number)}
        <HowPaid lang={lang} method={p.method} />
        <p className="text-lead">
          <StatusText tone={p.state === "paid" ? "ok" : "plain"}>{pay(lang, stateKey(p))}</StatusText>
        </p>
        {p.state === "no_seat" && p.on_waitlist ? <p className="text-lead">{pay(lang, "onWaitlist")}</p> : null}
        {p.part_paise ? <p className="text-body">{pay(lang, partKey(p), { amount: money(p.part_paise, lang) })}</p> : null}
        {/* A payment that got no seat is not a paid fee, so its receipt is not offered. */}
        {p.receipt && p.state !== "no_seat" ? (
          <a className={link} href={withQuery(`/account/payments/${p.id}`, { lang })}>
            {pay(lang, "receiptLink", { number: p.receipt })}
          </a>
        ) : null}
      </div>
    </MarginRow>
  );
}

export function PayLists({ v, heading, ...shared }: { v: MyPayments } & Shared) {
  const toPay = v.due.filter((d) => !d.waiting);
  const waiting = v.due.filter((d) => d.waiting);
  // A payment being checked whose fee is waited for is that row: how it was paid goes there, and it is not listed a second time.
  const waited = new Set(waiting.map(feeOf));
  const inWaiting = (p: Paid): boolean => p.state === "checking" && waited.has(feeOf(p));
  const made = v.payments.filter((p) => !inWaiting(p));
  const methodsOf = (d: Due): string[] => [...new Set(v.payments.filter((p) => inWaiting(p) && feeOf(p) === feeOf(d)).flatMap((p) => p.method ?? []))];
  const rows = (list: Due[]) => list.map((d) => <DueRow key={`${d.application_id}-${d.purpose}`} d={d} methods={d.waiting ? methodsOf(d) : []} {...shared} />);
  return (
    <>
      {toPay.length ? (
        <>
          {heading(pay(shared.lang, "toPay"))}
          {rows(toPay)}
        </>
      ) : null}
      {waiting.length ? (
        <>
          {heading(pay(shared.lang, "beingConfirmed"))}
          {rows(waiting)}
        </>
      ) : null}
      {made.length ? (
        <>
          {heading(pay(shared.lang, "made"))}
          {made.map((p) => (
            <PaidRow key={p.id} p={p} lang={shared.lang} />
          ))}
        </>
      ) : null}
    </>
  );
}
