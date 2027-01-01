import type { ApplyResult, PaymentsApi } from "./api";
import type { PaymentGateway } from "./types";

// The one way the gateway's news reaches the database, for the return page, the event pass and the nightly run alike: the payment is fetched
// from the gateway first, so nothing that arrived from outside is ever believed, and only the picked keys are handed over.
export async function applyPayment(d: { gateway: PaymentGateway; api: PaymentsApi }, paymentId: string, eventId?: string, now?: Date): Promise<ApplyResult> {
  const p = await d.gateway.fetchPayment(paymentId);
  // A payment with no order is not one of ours: the nightly check opens it as unknown.
  if (p.order_id === null) return { status: "no_order", payment_id: null };
  return d.api.applyPayment(p, eventId, now);
}
