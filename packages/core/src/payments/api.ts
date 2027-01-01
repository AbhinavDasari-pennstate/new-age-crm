import { rpc } from "../auth/api-client";
import type { GatewayPayment, SettlementItem } from "./types";

// What the routes and the worker ask of the database (the api.svc_* functions of 20270101100200 and 20270101120100), with the service key.

export type ApplyResult = { status: string; payment_id: string | null };
export type ClaimedEvent = { id: string; event_id: string; payment_ref: string; attempts: number };
export type ClaimedRefund = { id: string; payment_ref: string; amount_paise: number; gateway_refund_id: string | null; attempts: number };
export type RefundState = "sent" | "processed" | "failed";

export interface PaymentsApi {
  storeEvent(eventId: string, paymentRef: string, now?: Date): Promise<{ stored: boolean }>;
  attachOrder(paymentId: string, orderId: string): Promise<{ order_id: string }>;
  applyPayment(payment: GatewayPayment, eventId?: string, now?: Date): Promise<ApplyResult>;
  claimEvents(limit: number, now?: Date): Promise<ClaimedEvent[]>;
  finishEvent(id: string, code: string | null, now?: Date): Promise<void>;
  retryEvent(id: string, code: string, now?: Date): Promise<void>;
  claimRefunds(limit: number, now?: Date): Promise<ClaimedRefund[]>;
  /** status null: not done, try later. */
  refundResult(id: string, status: RefundState | null, gatewayRefundId: string | null, code: string | null, now?: Date): Promise<void>;
  reconcileDue(now?: Date): Promise<{ on: boolean; days: string[] }>;
  reconcileMissing(rows: GatewayPayment[]): Promise<string[]>;
  reconcile(day: string, rows: GatewayPayment[], settlements: SettlementItem[], recovered: number, now?: Date): Promise<void>;
  reconcileFailed(day: string, code: string, now?: Date): Promise<void>;
}

const at = (now?: Date): { p_now?: string } => (now ? { p_now: now.toISOString() } : {});

export class PostgrestPaymentsApi implements PaymentsApi {
  constructor(private readonly cfg: { baseUrl: string; serviceKey: string; fetch?: typeof fetch }) {}

  private call<T>(name: string, args: Record<string, unknown>): Promise<T> {
    return rpc<T>({ baseUrl: this.cfg.baseUrl, apiKey: this.cfg.serviceKey, token: this.cfg.serviceKey, ...(this.cfg.fetch ? { fetch: this.cfg.fetch } : {}) }, name, args);
  }

  storeEvent(eventId: string, paymentRef: string, now?: Date) {
    return this.call<{ stored: boolean }>("svc_store_payment_event", { p_event_id: eventId, p_payment_ref: paymentRef, ...at(now) });
  }
  attachOrder(paymentId: string, orderId: string) {
    return this.call<{ order_id: string }>("svc_attach_order", { p_payment_id: paymentId, p_order_id: orderId });
  }
  applyPayment(payment: GatewayPayment, eventId?: string, now?: Date) {
    return this.call<ApplyResult>("svc_apply_payment", { p_payment: payment, p_event_id: eventId ?? null, ...at(now) });
  }
  claimEvents(limit: number, now?: Date) {
    return this.call<ClaimedEvent[]>("svc_claim_payment_events", { p_limit: limit, ...at(now) });
  }
  async finishEvent(id: string, code: string | null, now?: Date) {
    await this.call("svc_finish_payment_event", { p_id: id, p_code: code, ...at(now) });
  }
  async retryEvent(id: string, code: string, now?: Date) {
    await this.call("svc_retry_payment_event", { p_id: id, p_code: code, ...at(now) });
  }
  claimRefunds(limit: number, now?: Date) {
    return this.call<ClaimedRefund[]>("svc_claim_refunds", { p_limit: limit, ...at(now) });
  }
  async refundResult(id: string, status: RefundState | null, gatewayRefundId: string | null, code: string | null, now?: Date) {
    await this.call("svc_refund_result", { p_refund_id: id, p_status: status, p_gateway_refund_id: gatewayRefundId, p_code: code, ...at(now) });
  }
  reconcileDue(now?: Date) {
    return this.call<{ on: boolean; days: string[] }>("svc_reconcile_due", { ...at(now) });
  }
  reconcileMissing(rows: GatewayPayment[]) {
    return this.call<string[]>("svc_reconcile_missing", { p_rows: rows });
  }
  async reconcile(day: string, rows: GatewayPayment[], settlements: SettlementItem[], recovered: number, now?: Date) {
    await this.call("svc_reconcile", { p_day: day, p_rows: rows, p_settlements: settlements, p_recovered: recovered, ...at(now) });
  }
  async reconcileFailed(day: string, code: string, now?: Date) {
    await this.call("svc_reconcile_failed", { p_day: day, p_code: code, ...at(now) });
  }
}
