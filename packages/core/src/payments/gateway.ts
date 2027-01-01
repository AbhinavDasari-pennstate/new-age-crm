import { createHmac, timingSafeEqual } from "node:crypto";
import type { Checkout, CheckoutFacts, GatewayOrder, GatewayPayment, GatewayRefund, PaymentGateway, SettlementItem } from "./types";

// The gateway client, over fetch (injected, so a test passes its own). An error is a code and whether to try again: never the gateway's words,
// a body or an id, so nothing of a card or of a payer can reach a log through one.

export class GatewayError extends Error {
  constructor(readonly code: string, readonly retry: boolean) {
    super(`gateway ${code}`);
    this.name = "GatewayError";
  }
}
const badAnswer = (): GatewayError => new GatewayError("bad_answer", true);

const TIMEOUT_MS = 10_000;
const PAYMENTS_PAGE = 100;
const SETTLEMENTS_PAGE = 1000;
// A list that never ends is a fault, not a reason to run for ever.
const MAX_PAGES = 2000;

const idOf = (prefix: "pay" | "order" | "rfnd"): RegExp => new RegExp(`^${prefix}_[A-Za-z0-9]{1,64}$`);
const PAY = idOf("pay");
const ORDER = idOf("order");
const REFUND = idOf("rfnd");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isPaymentId = (v: unknown): v is string => typeof v === "string" && PAY.test(v);

// ---- picking: the only way an answer is read -------------------------------------------------------------------------------

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw badAnswer();
  return v as Obj;
};
const str = (v: unknown, shape: RegExp): string => {
  if (typeof v !== "string" || !shape.test(v)) throw badAnswer();
  return v;
};
const money = (v: unknown): number => {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0 || v > 999_999_999_999_999) throw badAnswer();
  return v;
};
const oneOf = <T extends string>(v: unknown, values: readonly T[]): T => {
  if (!values.includes(v as T)) throw badAnswer();
  return v as T;
};

function pickPayment(v: unknown): GatewayPayment {
  const p = obj(v);
  return {
    id: str(p.id, PAY),
    order_id: p.order_id === null || p.order_id === undefined ? null : str(p.order_id, ORDER),
    amount: money(p.amount),
    currency: str(p.currency, /^[A-Za-z]{3}$/),
    status: oneOf(p.status, ["created", "authorized", "captured", "refunded", "failed"]),
    // Only a plain word: a method written any other way is dropped, never passed on.
    method: typeof p.method === "string" && /^[a-z_]{1,20}$/.test(p.method) ? p.method : null,
    captured: p.captured === true,
    amount_refunded: p.amount_refunded === undefined || p.amount_refunded === null ? 0 : money(p.amount_refunded),
    created_at: money(p.created_at),
  };
}
const pickOrder = (v: unknown): GatewayOrder => {
  const o = obj(v);
  return { id: str(o.id, ORDER), amount: money(o.amount), status: str(o.status, /^[a-z]{1,20}$/) };
};
function pickRefund(v: unknown): GatewayRefund {
  const r = obj(v);
  return {
    id: str(r.id, REFUND),
    payment_id: str(r.payment_id, PAY),
    amount: money(r.amount),
    status: oneOf(r.status, ["pending", "processed", "failed"]),
    // Someone refunding from the gateway's own screen may write anything in the receipt: only our row id comes through.
    receipt: typeof r.receipt === "string" && UUID.test(r.receipt) ? r.receipt : null,
  };
}
/** A settled payment or refund item, or null for anything the check does not take (an adjustment, a transfer, an item not settled yet). */
function pickSettlement(v: unknown): SettlementItem | null {
  const i = obj(v);
  const type = i.type;
  if (type !== "payment" && type !== "refund") return null;
  const ref = type === "payment" ? i.entity_id : i.payment_id;
  if (i.settled !== true || typeof ref !== "string" || !PAY.test(ref) || typeof i.settled_at !== "number" || !Number.isSafeInteger(i.settled_at) || i.settled_at < 0) return null;
  if (typeof i.settlement_id !== "string" || !/^setl_[A-Za-z0-9]{1,64}$/.test(i.settlement_id)) return null;
  return { type, payment_ref: ref, amount_paise: money(i.amount), settled_at: i.settled_at, settlement_id: i.settlement_id };
}
const items = (v: unknown): unknown[] => {
  const list = obj(v).items;
  if (!Array.isArray(list)) throw badAnswer();
  return list;
};

// ---- the signatures ----------------------------------------------------------------------------------------------------------

/** HMAC SHA256 in hex over the exact bytes, compared in constant time. A missing or wrong-shaped signature is false, never an error. */
function signed(secret: string, data: Uint8Array | string, signature: string | null | undefined): boolean {
  if (typeof signature !== "string" || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(data).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

// ---- the client ---------------------------------------------------------------------------------------------------------------

export type GatewayConfig = { baseUrl: string; keyId: string; keySecret: string; webhookSecret: string; fetch?: typeof fetch; timeoutMs?: number };

export class RazorpayGateway implements PaymentGateway {
  private readonly base: string;

  constructor(private readonly cfg: GatewayConfig) {
    this.base = cfg.baseUrl.replace(/\/+$/, "");
  }

  private async call(method: "GET" | "POST", path: string, body?: unknown, headers: Record<string, string> = {}): Promise<unknown> {
    let status: number;
    let text: string;
    try {
      const res = await (this.cfg.fetch ?? fetch)(`${this.base}${path}`, {
        method,
        headers: {
          authorization: `Basic ${Buffer.from(`${this.cfg.keyId}:${this.cfg.keySecret}`).toString("base64")}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: "error",
        signal: AbortSignal.timeout(this.cfg.timeoutMs ?? TIMEOUT_MS),
      });
      status = res.status;
      text = await res.text();
    } catch (e) {
      // The cause is left behind on purpose: its text is not ours.
      throw new GatewayError(e instanceof Error && e.name === "TimeoutError" ? "timeout" : "unreachable", true);
    }
    if (status < 200 || status > 299) throw new GatewayError(`http_${status}`, status === 409 || status === 429 || status >= 500);
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw badAnswer();
    }
  }

  private id(value: string, shape: RegExp): string {
    if (!shape.test(value)) throw new GatewayError("bad_id", false);
    return value;
  }

  async createOrder(amountPaise: number, receipt: string): Promise<GatewayOrder> {
    const order = pickOrder(await this.call("POST", "/v1/orders", { amount: amountPaise, currency: "INR", receipt }));
    if (order.amount !== amountPaise) throw badAnswer();
    return order;
  }

  async fetchPayment(id: string): Promise<GatewayPayment> {
    const p = pickPayment(await this.call("GET", `/v1/payments/${this.id(id, PAY)}`));
    if (p.id !== id) throw badAnswer();
    return p;
  }

  private async pages(path: string, size: number): Promise<unknown[]> {
    const all: unknown[] = [];
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const got = items(await this.call("GET", `${path}&count=${size}&skip=${page * size}`));
      all.push(...got);
      if (got.length < size) return all;
    }
    throw badAnswer();
  }

  async listPayments(fromSeconds: number, toSeconds: number): Promise<GatewayPayment[]> {
    return (await this.pages(`/v1/payments?from=${Math.floor(fromSeconds)}&to=${Math.floor(toSeconds)}`, PAYMENTS_PAGE)).map(pickPayment);
  }

  async refund(paymentId: string, amountPaise: number, key: string): Promise<GatewayRefund> {
    // The same key and the same body on every retry: the gateway answers with the refund it already made.
    return pickRefund(
      await this.call("POST", `/v1/payments/${this.id(paymentId, PAY)}/refund`, { amount: amountPaise, speed: "normal", receipt: key }, { "x-refund-idempotency": key }),
    );
  }

  async refundsOf(paymentId: string): Promise<GatewayRefund[]> {
    return items(await this.call("GET", `/v1/payments/${this.id(paymentId, PAY)}/refunds?count=${PAYMENTS_PAGE}`)).map(pickRefund);
  }

  async fetchRefund(id: string): Promise<GatewayRefund> {
    return pickRefund(await this.call("GET", `/v1/refunds/${this.id(id, REFUND)}`));
  }

  async settlements(day: string): Promise<SettlementItem[]> {
    const [year, month, date] = day.split("-").map(Number);
    const raw = await this.pages(`/v1/settlements/recon/combined?year=${year}&month=${month}&day=${date}`, SETTLEMENTS_PAGE);
    return raw.map(pickSettlement).filter((i): i is SettlementItem => i !== null);
  }

  checkout(o: CheckoutFacts): Checkout {
    // No prefill and no notes: the payer types their own contact on the gateway's page.
    return {
      action: `${this.base}/v1/checkout/embedded`,
      fields: {
        key_id: this.cfg.keyId, order_id: o.orderId, amount: String(o.amountPaise), currency: "INR",
        name: o.name, description: o.description, callback_url: o.callbackUrl, cancel_url: o.cancelUrl,
      },
    };
  }

  verifyWebhook(rawBody: Uint8Array, signature: string | null | undefined): boolean {
    return signed(this.cfg.webhookSecret, rawBody, signature);
  }

  verifyReturn(orderId: string | null | undefined, paymentId: string | null | undefined, signature: string | null | undefined): boolean {
    if (!orderId || !paymentId) return false;
    return signed(this.cfg.keySecret, `${orderId}|${paymentId}`, signature);
  }
}
