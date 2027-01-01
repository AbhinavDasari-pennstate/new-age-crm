import type { PaymentsApi } from "./api";
import { isPaymentId } from "./gateway";
import type { PaymentGateway } from "./types";

// The gateway's webhook. It is only a nudge: the signature is checked over the raw bytes before anything is read, and of the body only the
// payment's id is kept, once for each event id. The payment is fetched from the gateway later, by the worker. Nothing of the body is logged.
// The gateway sends an event again after anything but a 2xx, which is why a storage failure is a 503.

const PAYMENT_EVENTS = new Set(["payment.authorized", "payment.captured", "payment.failed"]);

export type PaymentWebhookResult = { status: 200 | 400 | 401 | 503 };

export async function handlePaymentWebhook(input: {
  gateway: PaymentGateway;
  api: PaymentsApi;
  rawBody: Uint8Array;
  signature: string | null;
  eventId: string | null;
}): Promise<PaymentWebhookResult> {
  if (!input.gateway.verifyWebhook(input.rawBody, input.signature)) return { status: 401 };
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(input.rawBody));
  } catch {
    return { status: 400 };
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return { status: 400 };
  const { event, payload } = body as { event?: unknown; payload?: { payment?: { entity?: { id?: unknown } } } | null };
  const paymentId = payload?.payment?.entity?.id;
  const eventId = input.eventId;
  if (typeof event !== "string" || !PAYMENT_EVENTS.has(event) || !eventId || !/^[\x21-\x7e]{1,100}$/.test(eventId) || !isPaymentId(paymentId)) return { status: 200 };
  try {
    await input.api.storeEvent(eventId, paymentId);
  } catch {
    return { status: 503 };
  }
  return { status: 200 };
}
