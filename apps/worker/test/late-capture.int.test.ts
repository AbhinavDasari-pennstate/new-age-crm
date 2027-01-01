import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { handlePaymentWebhook, runPaymentEvents, runPaymentRefunds } from "@newage/core/payments";
import { afterAll, describe, expect, it } from "vitest";
import type { Applicant } from "./payments-fixture";
import { paymentsWorld, type World } from "./payments-support";
import { ADMISSION_PAISE, moneyOf, offerSeats, runHoldsOut, seatCells, seatsOf } from "./seats-fixture";

// R2-M9: money that arrives after the hold ran out takes the seat if it is free and goes back if it is not, and the gateway is never asked
// to expire anything: our own hold is the only clock. Real webhook handler, event and refund passes, so this runs in the postgrest-flows job.
let w: World;
afterAll(async () => void (await w?.close()));

/** The order, then the hold runs out, then the money arrives by webhook. */
async function payLate(a: Applicant, meanwhile: () => void = () => undefined): Promise<string> {
  const { orderId } = await w.order(a, "admission_fee");
  runHoldsOut([a]);
  meanwhile();
  const p = w.gateway.pay(orderId);
  const hook = w.gateway.webhook("payment.captured", p.id);
  const answer = await handlePaymentWebhook({ gateway: w.rt.gateway, api: w.rt.api, rawBody: hook.rawBody, signature: hook.signature, eventId: hook.eventId });
  expect(answer.status).toBe(200);
  await runPaymentEvents(w.rt);
  return p.id;
}

describe("a payment captured after the hold ran out", () => {
  it("takes the seat when it is free, and is refunded when somebody else has it", async () => {
    w = await paymentsWorld(3);
    const [free, lost, other] = w.applicants as [Applicant, Applicant, Applicant];
    const cells = seatCells(w, { gen: 1, sc: 1 });

    offerSeats([free], cells.gen!);
    await payLate(free);
    expect(seatsOf([free])).toBe("allocated,released:expired");
    expect(moneyOf([free])).toBe("payment captured=1");

    offerSeats([lost], cells.sc!);
    const paymentId = await payLate(lost, () => offerSeats([other], cells.sc!));
    expect(seatsOf([lost])).toBe("released:expired");
    expect(seatsOf([other])).toBe("held");
    expect(moneyOf([lost])).toBe(`payment captured_no_seat=1\nrefund captured_no_seat queued ${ADMISSION_PAISE}=1/1`);

    await runPaymentRefunds(w.rt);
    expect(w.gateway.refunds.filter((r) => r.payment_id === paymentId).map((r) => r.amount)).toEqual([ADMISSION_PAISE]);
    expect(moneyOf([lost])).toBe(`payment refunded=1\nrefund captured_no_seat processed ${ADMISSION_PAISE}=1/1`);
  });
});

// The gateway's words for "stop taking money at this time" (orders, links, codes and pages).
const EXPIRY = /expire_by|close_by|expiry_by|expireBy|closeBy|expiryBy/;

describe("no gateway expiry", () => {
  it("is in nothing the stand-in received", () => {
    const orders = w.gateway.calls.filter((c) => c.method === "POST" && c.path === "/v1/orders");
    expect(orders).toHaveLength(2);
    for (const c of orders) expect(Object.keys(JSON.parse(c.body) as object).sort()).toEqual(["amount", "currency", "receipt"]);
    expect(JSON.stringify(w.gateway.calls.map((c) => [c.search, c.body]))).not.toMatch(EXPIRY);
  });

  it("is read by no code of the payment client, the worker or the database", () => {
    const root = fileURLToPath(new URL("../../..", import.meta.url));
    for (const dir of ["packages/core/src/payments", "apps/worker/src", "supabase/migrations"]) {
      const files = readdirSync(join(root, dir), { recursive: true, encoding: "utf8" }).filter((f) => /\.(ts|sql)$/.test(f));
      expect(files.length, dir).toBeGreaterThan(5);
      expect(files.filter((f) => EXPIRY.test(readFileSync(join(root, dir, f), "utf8"))), dir).toEqual([]);
    }
  });
});
