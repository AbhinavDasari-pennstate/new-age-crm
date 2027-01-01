import { randomBytes } from "node:crypto";
import { GatewayError, paymentsRuntime, type PaymentsRuntime } from "@newage/core/payments";
import type { NextRequest } from "next/server";
import { applicantPost, raisedFailure } from "../../../../../lib/applicant-route";

// Pay a fee. The database says whether it may be paid and how much (the browser sends no amount); an order is made at the gateway once and
// attached with the service key; the person is then sent to the checkout page, which posts them to the gateway's own page. Two taps at once may
// make two orders: the database keeps the first, so one order is paid and the other is never used.
const BACK = "/account/payments";
const PURPOSES = ["application_fee", "admission_fee"];

type Started = { status: string; payment_id: string; amount_paise: number; order_id: string | null };

export async function POST(req: NextRequest): Promise<Response> {
  return applicantPost(req, async ({ get, uuid, call, go }) => {
    const application = uuid("app");
    const purpose = get("purpose");
    // The child a parent was looking at comes back with them, as on the other account pages.
    const child = uuid("child");
    const back = child ? `${BACK}?child=${child}` : BACK;
    if (!application || !PURPOSES.includes(purpose)) return go(back, { error: "failed" });
    let rt: PaymentsRuntime | null;
    try {
      rt = paymentsRuntime(process.env);
    } catch {
      rt = null;
    }
    if (!rt) return go(back, { error: "off" });
    try {
      const s = await call<Started>("start_payment", { p_application_id: application, p_purpose: purpose });
      if (s.status !== "ready") return go(back, { error: s.status });
      if (!s.order_id) {
        // The gateway takes a receipt once and up to 40 characters: our payment id and eight more, so a try after a lost answer is not refused.
        const order = await rt.gateway.createOrder(s.amount_paise, s.payment_id.replaceAll("-", "") + randomBytes(4).toString("hex"));
        await rt.api.attachOrder(s.payment_id, order.id);
      }
      return go(`${BACK}/checkout?payment=${s.payment_id}`);
    } catch (e) {
      return go(back, { error: e instanceof GatewayError ? "gateway" : raisedFailure(e) });
    }
  });
}
