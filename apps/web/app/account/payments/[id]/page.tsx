import type { Metadata } from "next";
import { cache } from "react";
import { ReceiptSheet } from "../../../../components/payments/receipt-sheet";
import { keepWhole } from "../../../../components/payments/keep-whole";
import { PrintButton } from "../../../../components/portal/print-button";
import { Button } from "../../../../components/ui/button";
import { MarginRow } from "../../../../components/ui/margin";
import { applicant, ApplyFrame, NothingFound, UUID } from "../../../../lib/apply-page";
import { withQuery } from "../../../../lib/http";
import { H1 } from "../../../../lib/page-bits";
import type { Lang } from "../../../../lib/messages";
import { byOffice, paymentView, type Checkout, type MyPayments, type Paid, type PaymentView, type Receipt } from "../../../../lib/payments";
import { money, pay, type PayKey } from "../../../../lib/payments-copy";
import { onlineOpen } from "../../../../lib/payments-server";
import { pt } from "../../../../lib/portal-copy";
import { api } from "../../../../lib/session-server";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ lang?: string }> };

// One payment, as the database has it now: this is where the gateway's way back ends. The database is asked, never the gateway, so "Look
// again" is a plain link to this page. Somebody else's payment and one that is not there answer the same.
const read = cache(async (id: string, asked: string | undefined) => {
  const { session, lang } = await applicant(asked);
  const checkout = UUID.test(id) ? await api<Checkout>(session, "my_checkout", { p_payment_id: id }) : null;
  if (!checkout?.granted) return { lang, found: null };
  const mine = await api<MyPayments>(session, "my_payments", { p_lead_id: checkout.lead_id });
  const row = mine.granted ? mine.payments.find((p) => p.id === id) : undefined;
  const view = paymentView(checkout, row);
  const receipt = view === "receipt" ? await api<Receipt>(session, "payment_receipt", { p_id: id }) : null;
  return { lang, found: { checkout, view, row, receipt: receipt?.granted ? receipt : null, online: onlineOpen(mine) } };
});

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { lang, found } = await read((await params).id, (await searchParams).lang);
  return found?.receipt ? { title: { absolute: found.receipt.receipt_number } } : found ? { title: pay(lang, "yourPayment") } : {};
}

const link = "inline-flex min-h-11 min-w-11 items-center font-semibold text-pri underline underline-offset-4";
const SAYS: Record<Exclude<PaymentView, "receipt" | "no_seat">, PayKey> = {
  waived: "waived", returning: "returning", returned: "returned", office: "officeChecking", confirming: "confirming", already: "already", failed: "failed", failed_closed: "failed",
  no_seat_other: "noSeatOther",
};

/** What is said of a payment that got no seat, and of the waitlist. */
function noSeat(row: Paid | undefined, lang: Lang) {
  const office = byOffice(row?.method ?? null) ? "_office" : "";
  return (
    <>
      <p>{pay(lang, `state_no_seat${row?.on_waitlist ? "_waiting" : ""}${office}` as PayKey)}</p>
      {row?.on_waitlist ? <p className="mt-2">{pay(lang, "onWaitlist")}</p> : null}
    </>
  );
}

export default async function Payment({ params, searchParams }: Props) {
  const { id } = await params;
  const { lang, found } = await read(id, (await searchParams).lang);
  if (!found) return <NothingFound lang={lang} />;
  const { checkout, view, row, receipt, online } = found;
  const back = (
    <a className={link} href={withQuery("/account/payments", { child: checkout.lead_id, lang })}>
      {pay(lang, "backToPayments")}
    </a>
  );
  return (
    <ApplyFrame lang={lang} path={`/account/payments/${id}`}>
      {receipt ? (
        <>
          <ReceiptSheet r={receipt} lang={lang} />
          <MarginRow columnClassName="pt-3">
            <PrintButton label={pay(lang, "print")} />
            <p>{back}</p>
          </MarginRow>
        </>
      ) : (
        <MarginRow>
          <H1>{pay(lang, "yourPayment")}</H1>
          <p className="mt-2 text-lead">
            {pt(lang, checkout.purpose)} <span className="font-semibold tabular-nums">{money(checkout.amount_paise, lang)}</span>
          </p>
          <p className="text-body text-mut">{keepWhole(pay(lang, "applicationNo", { number: checkout.application_number }), checkout.application_number)}</p>
          {/* A receipt the database would not give is treated as not known yet. */}
          <div role="status" className="my-3 text-lead">
            {view === "no_seat" ? noSeat(row, lang) : <p>{pay(lang, view === "returning" && byOffice(row?.method ?? null) ? "returningOffice" : SAYS[view === "receipt" ? "confirming" : view])}</p>}
          </div>
          {view === "confirming" || view === "receipt" ? (
            <p>
              <a className={link} href={withQuery(`/account/payments/${id}`, { lang })}>{pay(lang, "lookAgain")}</a>
            </p>
          ) : null}
          {view === "failed" && online ? (
            <Button variant="primary" asChild>
              <a href={withQuery("/account/payments/checkout", { payment: id, lang })}>{pay(lang, "payAgain")}</a>
            </Button>
          ) : null}
          <p>{back}</p>
        </MarginRow>
      )}
    </ApplyFrame>
  );
}
