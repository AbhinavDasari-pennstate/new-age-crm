import type { PortalKey } from "./portal-copy";

// What the payer's pages read (api.my_payments, api.my_checkout, api.payment_receipt) and what they make of it. The database says what is due
// and who may pay; nothing here decides either. A page never calls "due", or offers to pay, money the college has or is waiting for.
export type Purpose = Extract<PortalKey, "application_fee" | "admission_fee">;

export type Due = { application_id: string; application_number: string; purpose: Purpose; amount_paise: number; due_at: string | null; code: "due" | "answer_first" | "expired"; waiting: "office" | "gateway" | null };
export type Paid = {
  id: string; application_number: string; purpose: Purpose; amount_paise: number; method: string | null;
  state: "paid" | "waived" | "checking" | "refunding" | "refunded"; paid_at: string | null; receipt: string | null;
};
export type MyPayments = { granted: boolean; code: string; online: boolean; due: Due[]; payments: Paid[] };
export type Checkout = { granted: false; code: string } | { granted: true; state: "open" | "waiting" | "paid" | "closed"; failed: boolean; order_id: string | null; amount_paise: number; purpose: Purpose; application_number: string; lead_id: string };
export type Receipt =
  | { granted: false; code: string }
  | {
      granted: true; receipt_number: string; paid_on: string; name: string; application_number: string; purpose: Purpose; method: string; amount_paise: number;
      payer: "applicant" | "guardian" | null; returned_on: string | null; tax: { percent: number; gstin: string | null; tax_paise: number; rest_paise: number } | null;
    };

/** The office's own ways of taking a fee, which a second person checks. */
export const byOffice = (method: string | null): boolean => method === "dd" || method === "bank_transfer" || method === "waiver";

export type FeeState = "pay" | "ask" | "confirming" | "expired" | "paid" | "none" | "unknown";

/** Where the fee of one application stands, for the step that waits on it. `open`: online payment may be offered. */
export function feeState(v: MyPayments | null, a: { id: string; application_number: string | null }, purpose: Purpose, open: boolean): FeeState {
  if (!v?.granted) return "unknown";
  const due = v.due.find((d) => d.application_id === a.id && d.purpose === purpose);
  if (due) return due.waiting ? "confirming" : due.code === "expired" ? "expired" : due.code === "due" && open ? "pay" : "ask";
  const rows = v.payments.filter((p) => p.application_number === a.application_number && p.purpose === purpose);
  if (rows.some((p) => p.state === "paid" || p.state === "waived")) return "paid";
  return rows.some((p) => p.state === "checking") ? "confirming" : "none";
}

export type PaymentView = "receipt" | "waived" | "returning" | "returned" | "office" | "confirming" | "already" | "failed" | "failed_closed";

/** What the page of one payment shows: its line in the list when it has one, and for a try that was only made or refused, the checkout's answer. */
export function paymentView(checkout: { state: "open" | "waiting" | "paid" | "closed"; failed: boolean }, row: Paid | undefined): PaymentView {
  if (row) {
    if (row.receipt) return "receipt";
    if (row.state === "waived") return "waived";
    // ponytail: "paid twice" is the only return there is until seats (R2-M9) add a payment with no seat.
    if (row.state === "refunding") return "returning";
    if (row.state === "refunded") return "returned";
    return byOffice(row.method) ? "office" : "confirming";
  }
  if (checkout.state === "paid") return "already";
  if (checkout.failed && checkout.state !== "waiting") return checkout.state === "open" ? "failed" : "failed_closed";
  return "confirming";
}
