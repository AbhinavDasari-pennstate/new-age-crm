import type { ReactNode } from "react";
import { fmtLong } from "../../lib/dates";
import type { Lang } from "../../lib/messages";
import { H1 } from "../../lib/page-bits";
import type { Receipt } from "../../lib/payments";
import { money, pay, type PayKey } from "../../lib/payments-copy";
import { college } from "../../lib/portal";
import { pt } from "../../lib/portal-copy";
import { MarginRow } from "../ui/margin";
import { keepWhole } from "./keep-whole";

// A fee receipt, for the payer and for the staff who read the payment. `data-receipt` is what the print style keeps (globals.css). On a page that
// has a heading of its own it is a section (h2).
export function ReceiptSheet({ r, lang, section }: { r: Extract<Receipt, { granted: true }>; lang: Lang; section?: boolean }) {
  const lines: [string, ReactNode][] = [
    [pay(lang, "rCollege"), college(process.env, lang).name],
    [pay(lang, "rNumber"), r.receipt_number],
    [pay(lang, "rDate"), fmtLong(r.paid_on, lang)],
    [pay(lang, "rFrom"), r.name],
    ...(r.payer ? [[pay(lang, "rPaidBy"), pay(lang, `payer_${r.payer}`)] as [string, ReactNode]] : []),
    [pay(lang, "rFor"), pt(lang, r.purpose)],
    [pay(lang, "rApplication"), keepWhole(r.application_number, r.application_number)],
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
    ...(r.part_returned_paise && r.part_returned_on
      ? [[pay(lang, "rPartReturned"), pay(lang, "rPartOn", { amount: money(r.part_returned_paise, lang), day: fmtLong(r.part_returned_on, lang) })] as [string, ReactNode]]
      : []),
  ];
  return (
    <MarginRow>
      <article data-receipt data-testid="receipt">
        {section ? <h2 className="pt-3.5 font-serif text-section font-semibold text-pri">{pay(lang, "receiptTitle")}</h2> : <H1>{pay(lang, "receiptTitle")}</H1>}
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
