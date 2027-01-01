import type { ClaimedEvent, PaymentsApi } from "./api";
import { applyPayment } from "./apply";
import { GatewayError } from "./gateway";
import type { PaymentGateway } from "./types";

// One pass over the webhook events: claim, apply, then finish or try again with a code. The database decides how long to wait and when to stop.

const BATCH = 50;
// Finished with its code: applying it again would answer the same.
const CANNOT = new Set(["unknown_order", "no_order", "wrong_amount"]);

export type EventPass = { done: number; retried: number };

export async function runPaymentEvents(d: { gateway: PaymentGateway; api: PaymentsApi }, now?: Date): Promise<EventPass> {
  const out: EventPass = { done: 0, retried: 0 };
  for (const e of await d.api.claimEvents(BATCH, now)) {
    // One event that cannot be recorded does not stop the rest: its claim lapses and it is looked at again.
    try {
      await one(d, e, out, now);
    } catch {
      // The database is not answering for this one.
    }
  }
  return out;
}

async function one(d: { gateway: PaymentGateway; api: PaymentsApi }, e: ClaimedEvent, out: EventPass, now?: Date): Promise<void> {
  let code: string | null;
  try {
    const r = await applyPayment(d, e.payment_ref, e.event_id, now);
    code = CANNOT.has(r.status) ? r.status : null;
  } catch (err) {
    // The gateway says there is no such payment. Anything else (also a wrong key, which is a 401) may work later.
    if (err instanceof GatewayError && (err.code === "http_400" || err.code === "http_404" || err.code === "bad_id")) {
      code = "gateway_unknown";
    } else {
      await d.api.retryEvent(e.id, err instanceof GatewayError ? err.code : "apply_failed", now);
      out.retried += 1;
      return;
    }
  }
  await d.api.finishEvent(e.id, code, now);
  out.done += 1;
}
