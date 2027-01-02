import { handlePaymentWebhook, runPaymentEvents, runPaymentRefunds, type ApplyResult } from "@newage/core/payments";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { storedEvents, type Applicant } from "./payments-fixture";
import { paymentsWorld, sql, type World } from "./payments-support";
import { ADMISSION_PAISE, again, moneyOf, offerSeats, seatCells, seatsOf } from "./seats-fixture";

// R2-M9: the gateway's news about an admission fee, replayed, with a held seat behind it. Real webhook handler, event pass and gateway
// client, so this runs in the postgrest-flows job.
let w: World;
let people: Applicant[];

beforeAll(async () => {
  w = await paymentsWorld(3);
  people = w.applicants;
  offerSeats(people, seatCells(w, { gen: 3 }).gen!);
});
afterAll(async () => void (await w?.close()));

type Hook = ReturnType<World["gateway"]["webhook"]>;
const deliver = async (h: Hook) => (await handlePaymentWebhook({ gateway: w.rt.gateway, api: w.rt.api, rawBody: h.rawBody, signature: h.signature, eventId: h.eventId })).status;
const pass = () => runPaymentEvents(w.rt);
const statuses = (answers: ApplyResult[]): string[] => answers.map((r) => r.status).sort();

describe("news about an admission fee, replayed", () => {
  it("keeps the hold through a failed try and gives one seat when the capture follows, and older news changes nothing", async () => {
    const a = people[0]!;
    const { orderId } = await w.order(a, "admission_fee");
    const p = w.gateway.fail(orderId);
    const failed = w.gateway.webhook("payment.failed", p.id);
    expect(await deliver(failed)).toBe(200);
    await pass();
    expect(moneyOf([a])).toBe("payment failed=1");
    expect(seatsOf([a])).toBe("held");

    w.gateway.capture(p.id);
    const captured = w.gateway.webhook("payment.captured", p.id);
    expect(await deliver(captured)).toBe(200);
    await pass();
    expect(seatsOf([a])).toBe("allocated");
    expect(moneyOf([a])).toBe("payment captured=1");

    const older = [w.gateway.webhook("payment.authorized", p.id), w.gateway.webhook("payment.failed", p.id)];
    for (const hook of [...older, failed]) expect(await deliver(hook)).toBe(200);
    await pass();
    expect(seatsOf([a])).toBe("allocated");
    expect(moneyOf([a])).toBe("payment captured=1");
  });

  it("takes the same capture delivered many times as one", async () => {
    const a = people[1]!;
    const { orderId } = await w.order(a, "admission_fee");
    const p = await w.rt.gateway.fetchPayment(w.gateway.pay(orderId).id);
    const answers = await Promise.all(Array.from({ length: 20 }, () => again(() => w.rt.api.applyPayment(p))));
    expect(statuses(answers)).toEqual(["captured", ...Array(19).fill("unchanged")]);

    const captured = w.gateway.webhook("payment.captured", p.id);
    expect(await Promise.all(Array.from({ length: 10 }, () => deliver(captured)))).toEqual(Array(10).fill(200));
    await pass();
    expect(await deliver(captured)).toBe(200);
    await pass();
    expect(sql(storedEvents(captured.eventId))).toBe("1");
    expect(seatsOf([a])).toBe("allocated");
    expect(moneyOf([a])).toBe("payment captured=1");
  });

  it("gives one seat and one refund for two captures of one offer", async () => {
    const a = people[2]!;
    const { orderId } = await w.order(a, "admission_fee");
    const both = await Promise.all([w.gateway.pay(orderId).id, w.gateway.pay(orderId).id].map((id) => w.rt.gateway.fetchPayment(id)));
    const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => again(() => w.rt.api.applyPayment(both[i % 2]!))));
    expect(statuses(answers)).toEqual(["captured", "duplicate", ...Array(18).fill("unchanged")]);
    expect(seatsOf([a])).toBe("allocated");
    expect(moneyOf([a])).toBe(`payment captured=1\npayment duplicate=1\nrefund duplicate_capture queued ${ADMISSION_PAISE}=1/1`);

    await runPaymentRefunds(w.rt);
    await runPaymentRefunds(w.rt);
    expect(w.gateway.refunds.filter((r) => both.some((b) => b.id === r.payment_id)).map((r) => r.amount)).toEqual([ADMISSION_PAISE]);
    expect(moneyOf([a])).toBe(`payment captured=1\npayment refunded=1\nrefund duplicate_capture processed ${ADMISSION_PAISE}=1/1`);
  });
});
