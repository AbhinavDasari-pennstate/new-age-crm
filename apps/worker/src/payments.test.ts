import { randomBytes, randomUUID } from "node:crypto";
import { createLogger } from "@newage/core/observability";
import { localGatewaySecrets, RazorpayGateway } from "@newage/core/payments";
import { fakeGateway } from "@newage/core/payments-test-support";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startPaymentJobs } from "./payments";

// The three payment jobs of the worker: events and refunds every 30 seconds, the nightly check looked at every 15 minutes, none overlapping
// itself, and only counts in the log (the real logger, which drops a field that is not on its list and counts how many it dropped).
const secrets = localGatewaySecrets(randomBytes(8).toString("hex"));
let lines: Record<string, unknown>[] = [];
const log = createLogger({ sink: (l) => void lines.push(JSON.parse(l)) });
beforeEach(() => {
  lines = [];
  vi.useFakeTimers();
});
afterEach(() => void vi.useRealTimers());

function setup() {
  const fake = fakeGateway(secrets);
  const gateway = new RazorpayGateway({ baseUrl: "http://127.0.0.1:1", ...secrets, fetch: fake.fetch });
  const claimed: string[] = [];
  const api = {
    claimEvents: vi.fn(async () => { claimed.push("events"); return []; }),
    claimRefunds: vi.fn(async () => { claimed.push("refunds"); return []; }),
    reconcileDue: vi.fn(async () => { claimed.push("night"); return { on: true, days: [] as string[] }; }),
    finishEvent: vi.fn(async () => undefined),
    applyPayment: vi.fn(async () => ({ status: "captured", payment_id: randomUUID() })),
    retryEvent: vi.fn(async () => undefined),
  };
  return { fake, gateway, api, claimed, runtime: { gateway, api: api as never } };
}

describe("the payment jobs", () => {
  it("looks at once, then events and refunds every 30 seconds and the night every 15 minutes, saying nothing while nothing happens", async () => {
    const s = setup();
    const jobs = startPaymentJobs({ runtime: s.runtime, log });
    await vi.advanceTimersByTimeAsync(0);
    expect(s.claimed.sort()).toEqual(["events", "night", "refunds"]);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(s.api.claimEvents).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.api.claimEvents).toHaveBeenCalledTimes(2);
    expect(s.api.claimRefunds).toHaveBeenCalledTimes(2);
    expect(s.api.reconcileDue).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(870_000);
    expect(s.api.reconcileDue).toHaveBeenCalledTimes(2);
    jobs.stop();
    await vi.advanceTimersByTimeAsync(900_000);
    expect(s.api.reconcileDue).toHaveBeenCalledTimes(2);
    expect(lines).toEqual([]);
  });

  it("leaves a run that is still going to finish", async () => {
    const s = setup();
    let release = (): void => undefined;
    s.api.claimRefunds.mockImplementation(() => new Promise((resolve) => { release = () => resolve([]); }));
    const jobs = startPaymentJobs({ runtime: s.runtime, log });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(s.api.claimRefunds).toHaveBeenCalledTimes(1);
    expect(s.api.claimEvents).toHaveBeenCalledTimes(5);
    release();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(s.api.claimRefunds).toHaveBeenCalledTimes(2);
    jobs.stop();
  });

  it("logs counts only, and a failure without its words", async () => {
    const s = setup();
    const order = await s.gateway.createOrder(5000, "r1");
    const paid = s.fake.pay(order.id);
    const ref = paid.id;
    s.api.claimEvents.mockResolvedValueOnce([{ id: randomUUID(), event_id: "evt_1", payment_ref: ref, attempts: 1 }] as never);
    s.api.claimRefunds.mockRejectedValueOnce(new Error("secret detail"));
    const jobs = startPaymentJobs({ runtime: s.runtime, log });
    await vi.advanceTimersByTimeAsync(0);
    jobs.stop();
    expect(lines.map((l) => l.event).sort()).toEqual(["payments.events", "payments.refunds_failed"]);
    expect(lines.find((l) => l.event === "payments.events")).toMatchObject({ count: 1 });
    expect(JSON.stringify(lines)).not.toContain(ref);
    expect(JSON.stringify(lines)).not.toContain("secret detail");
    expect(lines.every((l) => l.dropped === undefined)).toBe(true);
  });
});
