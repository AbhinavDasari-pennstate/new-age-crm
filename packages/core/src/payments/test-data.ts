import { randomUUID } from "node:crypto";
import type { PaymentsApi, ClaimedEvent, ClaimedRefund } from "./api";
import type { GatewayPayment, SettlementItem } from "./types";

// An in-memory stand-in for api.svc_* for the unit tests of the passes. It records the calls and answers what a test sets; it proves the
// TypeScript, not the SQL (the pgTAP files and the two integration tests do that).
export type FakeApi = PaymentsApi & {
  calls: [string, ...unknown[]][];
  events: ClaimedEvent[];
  refunds: ClaimedRefund[];
  due: { on: boolean; days: string[] };
  missing: string[];
  applied: Record<string, string>;
  fail: Set<string>;
};

export function fakeApi(): FakeApi {
  const calls: FakeApi["calls"] = [];
  const log = (name: string, ...args: unknown[]) => {
    calls.push([name, ...args]);
    if (api.fail.has(name)) {
      api.fail.delete(name);
      throw new Error("the database refused");
    }
  };
  const api: FakeApi = {
    calls, events: [], refunds: [], due: { on: true, days: [] }, missing: [], applied: {}, fail: new Set(),
    async storeEvent(eventId, paymentRef) { log("storeEvent", eventId, paymentRef); return { stored: true }; },
    async attachOrder(paymentId, orderId) { log("attachOrder", paymentId, orderId); return { order_id: orderId }; },
    async applyPayment(p: GatewayPayment, eventId) { log("applyPayment", p, eventId); return { status: api.applied[p.id] ?? "captured", payment_id: randomUUID() }; },
    async claimEvents() { log("claimEvents"); return api.events; },
    async finishEvent(id, code) { log("finishEvent", id, code); },
    async retryEvent(id, code) { log("retryEvent", id, code); },
    async claimRefunds() { log("claimRefunds"); return api.refunds; },
    async refundResult(id, status, gatewayRefundId, code) { log("refundResult", id, status, gatewayRefundId, code); },
    async reconcileDue() { log("reconcileDue"); return api.due; },
    async reconcileMissing(rows) { log("reconcileMissing", rows); return api.missing; },
    async reconcile(day, rows, settlements: SettlementItem[], recovered) { log("reconcile", day, rows, settlements, recovered); },
    async reconcileFailed(day, code) { log("reconcileFailed", day, code); },
  };
  return api;
}
