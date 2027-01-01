import { applyPayment, paymentsRuntime } from "@newage/core/payments";
import { NextResponse } from "next/server";
import { baseConfig, type BaseConfig } from "../../../../../lib/config";
import { addQuery, to } from "../../../../../lib/http";
import { readCappedBody } from "../../../../../lib/read-capped";

// Where the gateway posts the payer back to, from its own site, so there is no session to read and no origin to check: the signature is what
// counts. With a right one the payment is fetched and applied at once; the webhook brings it anyway if that fails. Our payment id in the
// address only chooses the page shown. Anything else, the failure fields too, is not read and nothing is done: the payments page then says that
// the payment was not completed, and to look again before paying twice.
const MAX_BODY = 16 * 1024;
const BACK = "/account/payments";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function config(): BaseConfig | null {
  try {
    return baseConfig();
  } catch {
    return null;
  }
}
const notSetUp = (): Response => new NextResponse("Sign-in is not set up on this server.", { status: 503 });

export async function POST(req: Request): Promise<Response> {
  const cfg = config();
  if (!cfg) return notSetUp();
  const bytes = await readCappedBody(req.body, MAX_BODY);
  if (!bytes) return new NextResponse(null, { status: 413 });
  let rt;
  try {
    rt = paymentsRuntime(process.env);
  } catch {
    rt = null;
  }
  const form = new URLSearchParams(new TextDecoder().decode(bytes));
  const paymentId = form.get("razorpay_payment_id");
  const url = new URL(req.url);
  const lang = url.searchParams.get("lang") === "hi" ? "hi" : undefined;
  if (!rt) return to(cfg.appUrl, BACK);
  if (!paymentId || !rt.gateway.verifyReturn(form.get("razorpay_order_id"), paymentId, form.get("razorpay_signature"))) return to(cfg.appUrl, addQuery(BACK, { error: "not_done", lang }));
  await applyPayment(rt, paymentId).catch(() => undefined);
  const ours = url.searchParams.get("payment") ?? "";
  const path = UUID.test(ours) ? `${BACK}/${ours}` : BACK;
  return to(cfg.appUrl, addQuery(path, { lang }));
}

/** The gateway's cancel address. */
export async function GET(): Promise<Response> {
  const cfg = config();
  return cfg ? to(cfg.appUrl, BACK) : notSetUp();
}
