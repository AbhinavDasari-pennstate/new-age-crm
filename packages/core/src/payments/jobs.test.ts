import { randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { applyPayment } from "./apply";
import { runPaymentEvents } from "./events";
import { RazorpayGateway } from "./gateway";
import { indiaDayBounds, runPaymentNightly } from "./nightly";
import { runPaymentRefunds } from "./refunds";
import { localGatewaySecrets } from "./runtime";
import { fakeApi } from "./test-data";
import { fakeGateway } from "./test-support";

const secrets = localGatewaySecrets(randomBytes(8).toString("hex"));
const setup = () => {
  const fake = fakeGateway(secrets);
  const gateway = new RazorpayGateway({ baseUrl: "http://127.0.0.1:1", ...secrets, fetch: fake.fetch });
  const api = fakeApi();
  return { fake, gateway, api };
};
type Setup = ReturnType<typeof setup>;
const order = (s: Setup, paise = 5000) => s.gateway.createOrder(paise, randomUUID().replaceAll("-", ""));
const named = (api: Setup["api"], name: string) => api.calls.filter((c) => c[0] === name);

describe("applying one payment", () => {
  it("fetches it from the gateway and passes only that", async () => {
    const s = setup();
    const p = s.fake.pay((await order(s)).id);
    expect(await applyPayment(s, p.id, "evt_1")).toMatchObject({ status: "captured" });
    expect(named(s.api, "applyPayment")[0]).toEqual(["applyPayment", await s.gateway.fetchPayment(p.id), "evt_1"]);
  });

  it("does not send a payment with no order to the database", async () => {
    const s = setup();
    const p = s.fake.pay(null);
    expect(await applyPayment(s, p.id)).toEqual({ status: "no_order", payment_id: null });
    expect(named(s.api, "applyPayment")).toEqual([]);
  });
});

describe("the event pass", () => {
  const event = (payment_ref: string) => ({ id: randomUUID(), event_id: `evt_${randomBytes(4).toString("hex")}`, payment_ref, attempts: 1 });

  it("applies and finishes what the gateway confirms, with a code for what cannot be taken", async () => {
    const s = setup();
    const a = s.fake.pay((await order(s)).id);
    const b = s.fake.pay((await order(s)).id);
    s.api.applied[b.id] = "unknown_order";
    s.api.events = [event(a.id), event(b.id), event("pay_nosuch")];
    const r = await runPaymentEvents(s);
    expect(r).toEqual({ done: 3, retried: 0 });
    expect(named(s.api, "finishEvent").map((c) => c.slice(1))).toEqual([[s.api.events[0]!.id, null], [s.api.events[1]!.id, "unknown_order"], [s.api.events[2]!.id, "gateway_unknown"]]);
  });

  it("tries again with a code when the gateway or the database cannot do it now", async () => {
    const s = setup();
    const a = s.fake.pay((await order(s)).id);
    s.api.events = [event(a.id)];
    s.fake.down(true);
    expect(await runPaymentEvents(s)).toEqual({ done: 0, retried: 1 });
    s.fake.down(false);
    s.fake.answerNext(401);
    await runPaymentEvents(s);
    s.api.fail.add("applyPayment");
    await runPaymentEvents(s);
    expect(named(s.api, "retryEvent").map((c) => c[2])).toEqual(["unreachable", "http_401", "apply_failed"]);
    expect(named(s.api, "finishEvent")).toEqual([]);
  });

  it("goes on when one event cannot even be recorded", async () => {
    const s = setup();
    const a = s.fake.pay((await order(s)).id);
    s.api.events = [event(a.id), event(a.id)];
    s.api.fail.add("finishEvent");
    expect(await runPaymentEvents(s)).toEqual({ done: 1, retried: 0 });
    expect(named(s.api, "finishEvent")).toHaveLength(2);
  });
});

describe("the refund pass", () => {
  const due = async (s: Setup, paise = 5000) => {
    const p = s.fake.pay((await order(s, paise)).id);
    return { id: randomUUID(), payment_ref: p.id, amount_paise: paise, gateway_refund_id: null as string | null, attempts: 1 };
  };
  const results = (s: Setup) => named(s.api, "refundResult").map((c) => c.slice(1));

  it("asks once with the row id and records what came back", async () => {
    const s = setup();
    const row = await due(s);
    s.api.refunds = [row];
    await runPaymentRefunds(s);
    expect(s.fake.refunds).toHaveLength(1);
    expect(results(s)).toEqual([[row.id, "processed", s.fake.refunds[0]!.id, null]]);
  });

  it("finds its own refund after an answer was lost, and does not ask twice", async () => {
    const s = setup();
    const row = await due(s);
    s.api.refunds = [row];
    s.fake.loseAnswer(/\/refund$/);
    await runPaymentRefunds(s);
    expect(results(s)).toEqual([[row.id, null, null, "unreachable"]]);
    await runPaymentRefunds(s);
    expect(s.fake.refunds).toHaveLength(1);
    expect(s.fake.calls.filter((c) => c.path.endsWith("/refund"))).toHaveLength(1);
    expect(results(s)[1]).toEqual([row.id, "processed", s.fake.refunds[0]!.id, null]);
  });

  it("refunds once when the job dies between the gateway and the database", async () => {
    const s = setup();
    const row = await due(s);
    s.api.refunds = [row];
    s.api.fail.add("refundResult");
    await runPaymentRefunds(s);
    await runPaymentRefunds(s);
    expect(s.fake.refunds).toHaveLength(1);
    expect(s.fake.refunds[0]!.amount).toBe(row.amount_paise);
  });

  it("refunds once when two passes run on the same row at once", async () => {
    const s = setup();
    const row = await due(s);
    s.api.refunds = [row];
    await Promise.all([runPaymentRefunds(s), runPaymentRefunds(s)]);
    expect(s.fake.refunds).toHaveLength(1);
    expect(results(s).map((r) => r[2])).toEqual([s.fake.refunds[0]!.id, s.fake.refunds[0]!.id]);
  });

  it("never asks for more than was paid", async () => {
    const s = setup();
    const row = await due(s);
    s.fake.refundOutside(row.payment_ref, 100);
    s.api.refunds = [row];
    await runPaymentRefunds(s);
    expect(s.fake.refunds).toHaveLength(1);
    expect(results(s)).toEqual([[row.id, null, null, "already_refunded"]]);
  });

  const asked = (s: Setup) => s.fake.calls.filter((c) => c.path.endsWith("/refund"));

  it("is done when the whole payment was given back by hand, with that refund's id, and asks for none", async () => {
    const s = setup();
    const row = await due(s);
    const byHand = s.fake.refundOutside(row.payment_ref, 5000);
    s.api.refunds = [row];
    expect(await runPaymentRefunds(s)).toMatchObject({ processed: 1, waiting: 0 });
    expect(results(s)).toEqual([[row.id, "processed", byHand.id, null]]);
    expect(asked(s)).toEqual([]);
  });

  it("is done with no id when it went back by hand in parts", async () => {
    const s = setup();
    const row = await due(s);
    s.fake.refundOutside(row.payment_ref, 2000);
    s.fake.refundOutside(row.payment_ref, 3000);
    s.api.refunds = [row];
    await runPaymentRefunds(s);
    expect(results(s)).toEqual([[row.id, "processed", null, null]]);
    expect(asked(s)).toEqual([]);
  });

  it("waits while a refund made by hand is not through yet", async () => {
    const s = setup();
    const row = await due(s);
    s.fake.refundsStayPending(true);
    s.fake.refundOutside(row.payment_ref, 5000);
    s.api.refunds = [row];
    await runPaymentRefunds(s);
    expect(results(s)).toEqual([[row.id, null, null, "already_refunded"]]);
    expect(asked(s)).toEqual([]);
  });

  it("looks the refund up by the id it holds, and follows it to the end", async () => {
    const s = setup();
    const row = await due(s);
    s.fake.refundsStayPending(true);
    s.api.refunds = [row];
    await runPaymentRefunds(s);
    expect(results(s)[0]![1]).toBe("sent");
    s.api.refunds = [{ ...row, gateway_refund_id: s.fake.refunds[0]!.id }];
    s.fake.finishRefund(s.fake.refunds[0]!.id, "failed");
    await runPaymentRefunds(s);
    expect(results(s)[1]).toEqual([row.id, "failed", s.fake.refunds[0]!.id, null]);
    expect(s.fake.calls.filter((c) => c.path.endsWith("/refund"))).toHaveLength(1);
  });

  it("tries later, with a code, when the gateway refuses or is busy", async () => {
    const s = setup();
    const row = await due(s);
    s.api.refunds = [row];
    s.fake.answerNext(409, /\/refund$/);
    await runPaymentRefunds(s);
    s.fake.answerNext(400, /\/refund$/);
    await runPaymentRefunds(s);
    s.fake.down(true);
    await runPaymentRefunds(s);
    expect(results(s).map((r) => r[3])).toEqual(["http_409", "http_400", "unreachable"]);
  });
});

describe("India days", () => {
  it("run from midnight to the last second, in seconds of the world", () => {
    const b = indiaDayBounds("2027-03-05");
    expect(b.from).toBe(Date.parse("2027-03-05T00:00:00+05:30") / 1000);
    expect(b.to).toBe(Date.parse("2027-03-05T23:59:59+05:30") / 1000);
    expect(indiaDayBounds("2027-01-01").from).toBe(Date.parse("2026-12-31T18:30:00Z") / 1000);
    expect(indiaDayBounds("2028-02-29").to + 1).toBe(indiaDayBounds("2028-03-01").from);
  });

  it("does not move with the machine's own clock zone", () => {
    const edge = indiaDayBounds("2027-03-05");
    expect(edge.to - edge.from).toBe(86_399);
  });
});

describe("the nightly run", () => {
  const at = (iso: string) => Date.parse(iso) / 1000;

  it("lists from three days before, applies what was missed, reads two days of settlements, and reconciles", async () => {
    const s = setup();
    const o = await order(s);
    const early = s.fake.pay(o.id, { at: at("2027-03-02T00:00:00+05:30") });
    const tooEarly = s.fake.pay(o.id, { at: at("2027-03-01T23:59:59+05:30") });
    const late = s.fake.pay(o.id, { at: at("2027-03-05T23:59:59+05:30") });
    const tooLate = s.fake.pay(o.id, { at: at("2027-03-06T00:00:00+05:30") });
    s.fake.settle("2027-03-04", [early.id]);
    s.fake.settle("2027-03-05", [late.id]);
    s.api.due = { on: true, days: ["2027-03-05"] };
    s.api.missing = [late.id];
    expect(await runPaymentNightly(s)).toEqual({ checked: 1, failed: 0 });
    const [, day, rows, settlements, recovered] = named(s.api, "reconcile")[0]!;
    expect(day).toBe("2027-03-05");
    expect((rows as { id: string }[]).map((r) => r.id).sort()).toEqual([early.id, late.id].sort());
    expect((settlements as { payment_ref: string }[]).map((x) => x.payment_ref).sort()).toEqual([early.id, late.id].sort());
    expect(recovered).toBe(1);
    expect(named(s.api, "applyPayment")).toHaveLength(1);
    expect(tooEarly.id).not.toBe(tooLate.id);
  });

  it.each(["no_seat", "refunded"])("counts a payment answered %s as recovered: it was missing and is now on our books", async (answer) => {
    const s = setup();
    const p = s.fake.pay((await order(s)).id, { at: at("2027-03-05T10:00:00+05:30") });
    s.api.due = { on: true, days: ["2027-03-05"] };
    s.api.missing = [p.id];
    s.api.applied[p.id] = answer;
    await runPaymentNightly(s);
    expect(named(s.api, "reconcile")[0]![4]).toBe(1);
  });

  it("records nothing for an authorisation the gateway gave back uncaptured", async () => {
    const s = setup();
    const p = s.fake.authorise((await order(s)).id, { at: at("2027-03-05T10:00:00+05:30") });
    s.fake.expire(p.id);
    s.api.due = { on: true, days: ["2027-03-05"] };
    await runPaymentNightly(s);
    const [, , rows, , recovered] = named(s.api, "reconcile")[0]!;
    // The database tells it from money taken and given back by "captured".
    expect(rows).toMatchObject([{ id: p.id, status: "refunded", captured: false, amount_refunded: 5000 }]);
    expect(recovered).toBe(0);
    expect(named(s.api, "applyPayment")).toEqual([]);
  });

  it("records a day that failed and still tries the next", async () => {
    const s = setup();
    s.api.due = { on: true, days: ["2027-03-04", "2027-03-05"] };
    s.fake.answerNext(500, /\/v1\/payments$/);
    expect(await runPaymentNightly(s)).toEqual({ checked: 1, failed: 1 });
    expect(named(s.api, "reconcileFailed")).toEqual([["reconcileFailed", "2027-03-04", "http_500"]]);
    expect(named(s.api, "reconcile").map((c) => c[1])).toEqual(["2027-03-05"]);
  });

  it("does nothing while there is nothing due", async () => {
    const s = setup();
    s.api.due = { on: false, days: [] };
    expect(await runPaymentNightly(s)).toEqual({ checked: 0, failed: 0 });
    expect(s.fake.calls).toEqual([]);
  });
});
