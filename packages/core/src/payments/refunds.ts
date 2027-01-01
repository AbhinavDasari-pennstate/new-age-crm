import type { ClaimedRefund, PaymentsApi, RefundState } from "./api";
import { GatewayError } from "./gateway";
import type { GatewayRefund, PaymentGateway } from "./types";

// One pass over the refunds that are due. Our refund may already be at the gateway (an answer lost, a job that died), so it is looked for
// before it is asked for, and it is asked for with the refund row's id as receipt and idempotency key, the same body every time.

const BATCH = 50;
const STATE: Record<GatewayRefund["status"], RefundState> = { pending: "sent", processed: "processed", failed: "failed" };

export type RefundPass = { sent: number; processed: number; failed: number; waiting: number };

export async function runPaymentRefunds(d: { gateway: PaymentGateway; api: PaymentsApi }, now?: Date): Promise<RefundPass> {
  const out: RefundPass = { sent: 0, processed: 0, failed: 0, waiting: 0 };
  for (const row of await d.api.claimRefunds(BATCH, now)) {
    try {
      await one(d, row, out, now);
    } catch {
      // The database could not record it: the claim lapses, and the next pass finds the refund at the gateway.
    }
  }
  return out;
}

async function one(d: { gateway: PaymentGateway; api: PaymentsApi }, row: ClaimedRefund, out: RefundPass, now?: Date): Promise<void> {
  const later = async (code: string): Promise<void> => {
    await d.api.refundResult(row.id, null, null, code, now);
    out.waiting += 1;
  };
  let refund: GatewayRefund | undefined;
  try {
    const payment = await d.gateway.fetchPayment(row.payment_ref);
    // A held id is ours; else the payment's refunds are read and ours found by its receipt.
    const made = row.gateway_refund_id ? [] : await d.gateway.refundsOf(row.payment_ref);
    refund = row.gateway_refund_id ? await d.gateway.fetchRefund(row.gateway_refund_id) : made.find((r) => r.receipt === row.id);
    if (!refund) {
      // Given back whole some other way, by a person in the gateway's dashboard: done. The id is kept when one refund is plainly it.
      const done = made.filter((r) => r.status === "processed");
      if (done.reduce((sum, r) => sum + r.amount, 0) >= payment.amount) {
        const ours = done.filter((r) => r.amount === row.amount_paise);
        await d.api.refundResult(row.id, "processed", ours.length === 1 ? ours[0]!.id : null, null, now);
        out.processed += 1;
        return;
      }
      // Never more than was paid: money already returned some other way waits for a person.
      if (payment.amount_refunded + row.amount_paise > payment.amount) return await later("already_refunded");
      refund = await d.gateway.refund(row.payment_ref, row.amount_paise, row.id);
    }
  } catch (err) {
    if (!(err instanceof GatewayError)) throw err;
    return later(err.code);
  }
  if (refund.payment_id !== row.payment_ref || refund.amount !== row.amount_paise) return later("refund_mismatch");
  const state = STATE[refund.status];
  await d.api.refundResult(row.id, state, refund.id, null, now);
  out[state] += 1;
}
