import { randomBytes } from "node:crypto";
import { handlePaymentWebhook, runPaymentEvents, runPaymentRefunds, type ApplyResult } from "@newage/core/payments";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applicationState, FEE_PAISE, paymentsOf, refundsOf, storedEvents, type Applicant } from "./payments-fixture";
import { paymentsWorld, sql, type World } from "./payments-support";

// R2-M6 through PostgREST with the local stand-in of the gateway: the roadmap's replays (failed then captured, duplicate webhook, out of order),
// a bad signature refused, a second payment refunded once, and the same news arriving many times at once. The webhook handler, the event and
// refund passes and the gateway client are the real ones. The rows are SQL, so this runs in the postgrest-flows job.
let w: World;
let people: Applicant[];

beforeAll(async () => {
  w = await paymentsWorld(5);
  people = w.applicants;
});
afterAll(async () => void (await w?.close()));

type Hook = ReturnType<World["gateway"]["webhook"]>;
const deliver = (h: Hook, signature = h.signature) =>
  handlePaymentWebhook({ gateway: w.rt.gateway, api: w.rt.api, rawBody: h.rawBody, signature, eventId: h.eventId });
const pass = () => runPaymentEvents(w.rt);
const count = (statuses: ApplyResult[], status: string): number => statuses.filter((r) => r.status === status).length;

describe("the gateway's news, replayed", () => {
  it("refuses a bad signature, then takes a failed payment that is captured afterwards, once however often the event comes", async () => {
    const a = people[0]!;
    const { orderId } = await w.order(a);
    const p = w.gateway.fail(orderId);

    const failed = w.gateway.webhook("payment.failed", p.id);
    expect((await deliver(failed, randomBytes(32).toString("hex"))).status).toBe(401);
    expect(sql(storedEvents(failed.eventId))).toBe("0");
    expect((await deliver(failed)).status).toBe(200);
    await pass();
    expect(sql(paymentsOf(a.applicationId))).toBe("failed:false");

    w.gateway.capture(p.id);
    const captured = w.gateway.webhook("payment.captured", p.id);
    expect((await deliver(captured)).status).toBe(200);
    expect((await deliver(captured)).status).toBe(200);
    // The failed event and the captured one: the captured one delivered twice is stored once.
    expect(sql(storedEvents(failed.eventId, captured.eventId))).toBe("2");
    await pass();
    expect((await deliver(captured)).status).toBe(200);
    await pass();
    // Once handled, the same event is still known and not stored again.
    expect(sql(storedEvents(failed.eventId, captured.eventId))).toBe("2");
    expect(sql(paymentsOf(a.applicationId))).toBe("captured:true");
    expect(sql(applicationState(a.applicationId))).toBe("fee_paid:1");
    expect(sql(refundsOf(a.applicationId))).toBe("");
  });

  it("stays captured when older news arrives after the capture", async () => {
    const a = people[1]!;
    const { orderId } = await w.order(a);
    const p = w.gateway.pay(orderId);
    await deliver(w.gateway.webhook("payment.captured", p.id));
    await pass();
    await deliver(w.gateway.webhook("payment.authorized", p.id));
    await deliver(w.gateway.webhook("payment.failed", p.id));
    await pass();
    expect(sql(paymentsOf(a.applicationId))).toBe("captured:true");
    expect(sql(applicationState(a.applicationId))).toBe("fee_paid:1");
  });

  it("refunds a second payment of the same fee once", async () => {
    const a = people[2]!;
    const { orderId } = await w.order(a);
    const first = w.gateway.pay(orderId);
    const second = w.gateway.pay(orderId);
    for (const p of [first, second]) await deliver(w.gateway.webhook("payment.captured", p.id));
    await pass();
    expect(sql(paymentsOf(a.applicationId))).toBe("captured:true,duplicate:false");
    expect(sql(refundsOf(a.applicationId))).toBe(`queued:${FEE_PAISE}`);
    await runPaymentRefunds(w.rt);
    await runPaymentRefunds(w.rt);
    expect(w.gateway.refunds.filter((r) => [first.id, second.id].includes(r.payment_id))).toHaveLength(1);
    expect(sql(refundsOf(a.applicationId))).toBe(`processed:${FEE_PAISE}`);
    expect(sql(paymentsOf(a.applicationId))).toBe("captured:true,refunded:false");
  });

  it("takes the same capture sent twenty times at once as one", async () => {
    const a = people[3]!;
    const { orderId } = await w.order(a);
    const p = await w.rt.gateway.fetchPayment(w.gateway.pay(orderId).id);
    const answers = await Promise.all(Array.from({ length: 20 }, () => w.rt.api.applyPayment(p)));
    expect(count(answers, "captured")).toBe(1);
    expect(count(answers, "unchanged")).toBe(19);
    expect(sql(paymentsOf(a.applicationId))).toBe("captured:true");
    expect(sql(applicationState(a.applicationId))).toBe("fee_paid:1");
    expect(sql(refundsOf(a.applicationId))).toBe("");
  });

  it("captures one of two payments of one fee arriving at once and queues one refund for the other", async () => {
    const a = people[4]!;
    const { orderId } = await w.order(a);
    const both = await Promise.all([w.gateway.pay(orderId).id, w.gateway.pay(orderId).id].map((id) => w.rt.gateway.fetchPayment(id)));
    const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => w.rt.api.applyPayment(both[i % 2]!)));
    expect(count(answers, "captured")).toBe(1);
    expect(count(answers, "duplicate")).toBe(1);
    expect(count(answers, "unchanged")).toBe(18);
    expect(sql(paymentsOf(a.applicationId))).toBe("captured:true,duplicate:false");
    expect(sql(applicationState(a.applicationId))).toBe("fee_paid:1");
    expect(sql(refundsOf(a.applicationId))).toBe(`queued:${FEE_PAISE}`);
  });
});
