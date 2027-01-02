import { paymentsRuntime, returnUrl, type PaymentsRuntime } from "@newage/core/payments";
import { Button } from "../../../../components/ui/button";
import { MarginRow } from "../../../../components/ui/margin";
import { applicant, ApplyFrame, NothingFound, UUID } from "../../../../lib/apply-page";
import { admissionsContact, baseConfig } from "../../../../lib/config";
import { withQuery } from "../../../../lib/http";
import { AdmissionsLinks, H1, Say } from "../../../../lib/page-bits";
import type { Checkout } from "../../../../lib/payments";
import { keepWhole } from "../../../../components/payments/keep-whole";
import { money, pay } from "../../../../lib/payments-copy";
import { college } from "../../../../lib/portal";
import { pt } from "../../../../lib/portal-copy";
import { api } from "../../../../lib/session-server";

export const dynamic = "force-dynamic";

function runtime(): PaymentsRuntime | null {
  try {
    return paymentsRuntime(process.env);
  } catch {
    return null;
  }
}

// The step between the pay button and the gateway's own page. The form posts there with the gateway's fields: the order, the amount, the
// college's name and our addresses, and nothing of any person.
export default async function CheckoutPage({ searchParams }: { searchParams: Promise<{ lang?: string; payment?: string }> }) {
  const q = await searchParams;
  const { session, lang } = await applicant(q.lang);
  const id = q.payment ?? "";
  const c = UUID.test(id) ? await api<Checkout>(session, "my_checkout", { p_payment_id: id }) : null;
  if (!c?.granted) return <NothingFound lang={lang} />;
  const rt = runtime();
  const app = baseConfig().appUrl.replace(/\/+$/, "");
  const out = c.state === "open" && rt && c.order_id
    ? rt.gateway.checkout({ orderId: c.order_id, amountPaise: c.amount_paise, name: college().name, description: pt("en", c.purpose), callbackUrl: returnUrl(app, id, lang), cancelUrl: `${app}/api/v1/payments/return` })
    : null;
  const back = withQuery("/account/payments", { child: c.lead_id, lang });
  return (
    <ApplyFrame lang={lang} path="/account/payments/checkout" query={{ payment: id }}>
      <MarginRow>
        <H1>{pay(lang, "checkoutTitle")}</H1>
        <p className="mt-2 text-lead">
          {pt(lang, c.purpose)} <span className="font-semibold tabular-nums">{money(c.amount_paise, lang)}</span>
        </p>
        <p className="text-body text-mut">{keepWhole(pay(lang, "applicationNo", { number: c.application_number }), c.application_number)}</p>
        {out ? (
          <>
            <p className="mt-3 mb-3 text-lead">{pay(lang, "checkoutNote")}</p>
            <form method="post" action={out.action}>
              {Object.entries(out.fields).map(([name, value]) => (
                <input key={name} type="hidden" name={name} value={value} />
              ))}
              <Button variant="primary" type="submit" wrap>{pay(lang, "goToPaymentPage")}</Button>
            </form>
            <a className="inline-flex min-h-11 min-w-11 items-center text-pri underline underline-offset-4" href={back}>{pay(lang, "back")}</a>
          </>
        ) : (
          <>
            <Say>{pay(lang, c.state === "paid" ? "already" : c.state === "no_seat" ? "noSeatOther" : c.state === "waiting" ? "confirmingDue" : rt ? "notOpen" : "err_off")}</Say>
            {!rt && c.state !== "paid" ? <AdmissionsLinks contact={admissionsContact()} /> : null}
            <a className="inline-flex min-h-11 items-center font-semibold text-pri underline underline-offset-4" href={back}>{pay(lang, "backToPayments")}</a>
          </>
        )}
      </MarginRow>
    </ApplyFrame>
  );
}
