import type { Metadata } from "next";
import { cache, type ReactNode } from "react";
import { PrintButton } from "../../../../components/portal/print-button";
import { Button } from "../../../../components/ui/button";
import { MarginRow } from "../../../../components/ui/margin";
import { applicant, ApplyFrame, NothingFound, UUID } from "../../../../lib/apply-page";
import { fmtLong } from "../../../../lib/dates";
import { withQuery } from "../../../../lib/http";
import type { Lang } from "../../../../lib/messages";
import { H1 } from "../../../../lib/page-bits";
import { paymentView, type Checkout, type MyPayments, type PaymentView, type Receipt } from "../../../../lib/payments";
import { money, pay, type PayKey } from "../../../../lib/payments-copy";
import { onlineOpen } from "../../../../lib/payments-server";
import { college } from "../../../../lib/portal";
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
  return { lang, found: { checkout, view, receipt: receipt?.granted ? receipt : null, online: onlineOpen(mine) } };
});

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { lang, found } = await read((await params).id, (await searchParams).lang);
  return found?.receipt ? { title: { absolute: found.receipt.receipt_number } } : found ? { title: pay(lang, "yourPayment") } : {};
}

const link = "inline-flex min-h-11 min-w-11 items-center font-semibold text-pri underline underline-offset-4";
const SAYS: Record<Exclude<PaymentView, "receipt">, PayKey> = {
  waived: "waived", returning: "returning", returned: "returned", office: "officeChecking", confirming: "confirming", already: "already", failed: "failed", failed_closed: "failed",
};

function ReceiptSheet({ r, lang }: { r: Extract<Receipt, { granted: true }>; lang: Lang }) {
  const lines: [string, ReactNode][] = [
    [pay(lang, "rCollege"), college(process.env, lang).name],
    [pay(lang, "rNumber"), r.receipt_number],
    [pay(lang, "rDate"), fmtLong(r.paid_on, lang)],
    [pay(lang, "rFrom"), r.name],
    ...(r.payer ? [[pay(lang, "rPaidBy"), pay(lang, `payer_${r.payer}`)] as [string, ReactNode]] : []),
    [pay(lang, "rFor"), pt(lang, r.purpose)],
    [pay(lang, "rApplication"), r.application_number],
    [pay(lang, "rMethod"), pay(lang, `method_${r.method}` as PayKey)],
    ...(r.tax
      ? ([
          ...(r.tax.gstin ? [[pay(lang, "rGstin"), r.tax.gstin]] : []),
          [pay(lang, "rBeforeTax"), money(r.tax.rest_paise, lang)],
          [pay(lang, "rTax", { percent: String(r.tax.percent) }), money(r.tax.tax_paise, lang)],
        ] as [string, ReactNode][])
      : []),
    [pay(lang, "rAmount"), <b key="amount" className="font-semibold">{money(r.amount_paise, lang)}</b>],
    ...(r.returned_on ? [[pay(lang, "rReturned"), fmtLong(r.returned_on, lang)] as [string, ReactNode]] : []),
  ];
  return (
    <MarginRow>
      <article data-receipt data-testid="receipt">
        <H1>{pay(lang, "receiptTitle")}</H1>
        <dl className="mt-3">
          {lines.map(([label, value]) => (
            <div key={label} className="border-b border-line py-2">
              <dt className="text-small text-mut">{label}</dt>
              <dd className="text-lead break-words tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </article>
    </MarginRow>
  );
}

export default async function Payment({ params, searchParams }: Props) {
  const { id } = await params;
  const { lang, found } = await read(id, (await searchParams).lang);
  if (!found) return <NothingFound lang={lang} />;
  const { checkout, view, receipt, online } = found;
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
          <p className="text-body text-mut">{pay(lang, "applicationNo", { number: checkout.application_number })}</p>
          {/* A receipt the database would not give is treated as not known yet. */}
          <p role="status" className="my-3 text-lead">{pay(lang, SAYS[view === "receipt" ? "confirming" : view])}</p>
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
