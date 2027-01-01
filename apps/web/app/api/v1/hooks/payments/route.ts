import { handlePaymentWebhook, paymentsRuntime } from "@newage/core/payments";
import { readCappedBody } from "../../../../../lib/read-capped";

// The payment gateway's webhook. The signature is the credential: no cookie, no origin check. It is checked over the raw bytes, the payment's
// id is stored once, and everything else happens in the worker. While no gateway is configured the route answers 503 and stores nothing.
const MAX_BODY = 256 * 1024;

export async function POST(req: Request): Promise<Response> {
  let rt;
  try {
    rt = paymentsRuntime(process.env);
  } catch {
    rt = null;
  }
  if (!rt) return Response.json({ error: "payments are not set up" }, { status: 503 });
  const rawBody = await readCappedBody(req.body, MAX_BODY);
  if (!rawBody) return new Response(null, { status: 413 });
  const r = await handlePaymentWebhook({
    gateway: rt.gateway, api: rt.api, rawBody, signature: req.headers.get("x-razorpay-signature"), eventId: req.headers.get("x-razorpay-event-id"),
  }).catch(() => ({ status: 503 }));
  return new Response(null, { status: r.status });
}
