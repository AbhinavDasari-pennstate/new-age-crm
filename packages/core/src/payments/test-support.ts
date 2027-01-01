import { createHmac, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { localGatewaySecrets } from "./runtime";

// An in-memory stand-in for the gateway, answering its documented HTTP shapes, for tests only: the app never imports this file. Unit tests use
// it through the real client; startGatewayServer puts the same stand-in on localhost for the browser suite and the integration tests, with a
// page that stands for the hosted checkout.

type Secrets = ReturnType<typeof localGatewaySecrets>;
type Rec = Record<string, unknown>;

// Words that stand for a card, a person and the gateway's own text. Nothing of them may come out of the client.
export const PRIVATE_MARKERS = ["PRIVATE-card", "PRIVATE-vpa", "PRIVATE-email", "PRIVATE-contact", "PRIVATE-note", "PRIVATE-error", "PRIVATE-bank"];
const privateFields = (): Rec => ({
  card: { last4: "PRIVATE-card", network: "Visa" }, card_id: "card_PRIVATE-card", vpa: "PRIVATE-vpa@bank", upi: { vpa: "PRIVATE-vpa@bank" }, email: "PRIVATE-email@x.invalid",
  contact: "PRIVATE-contact", customer_id: "cust_PRIVATE-contact", token_id: "token_PRIVATE-card", notes: { by: "PRIVATE-note" }, bank: "PRIVATE-bank", wallet: "PRIVATE-bank",
  acquirer_data: { rrn: "PRIVATE-bank" }, error_description: "PRIVATE-error",
});

const ID_LENGTH = 7;
const newId = (prefix: string): string => `${prefix}_${randomBytes(ID_LENGTH).toString("hex")}`;
const nowSeconds = (): number => Math.floor(Date.now() / 1000);

export type FakeCall = { method: string; path: string; search: string; headers: Record<string, string>; body: string };
export type FakeRefund = { id: string; payment_id: string; amount: number; status: "pending" | "processed" | "failed"; receipt: string | null };

export function fakeGateway(secrets: Secrets) {
  const orders = new Map<string, Rec>();
  const payments = new Map<string, Rec>();
  const refunds: FakeRefund[] = [];
  const settlementItems: { day: string; item: Rec }[] = [];
  const idempotent = new Map<string, { body: string; id: string }>();
  const calls: FakeCall[] = [];
  let isDown = false;
  let pendingRefunds = false;
  let next: { status: number; path: RegExp } | null = null;
  let lose: RegExp | null = null;

  const sign = (data: Uint8Array | string): string => createHmac("sha256", secrets.webhookSecret).update(data).digest("hex");
  const signReturn = (orderId: string, paymentId: string): string => createHmac("sha256", secrets.keySecret).update(`${orderId}|${paymentId}`).digest("hex");

  const addPayment = (orderId: string | null, status: "created" | "authorized" | "captured" | "failed", o: { id?: string; at?: number; amount?: number; method?: string } = {}) => {
    const order = orderId ? orders.get(orderId) : undefined;
    const id = o.id ?? newId("pay");
    payments.set(id, {
      id, entity: "payment", amount: o.amount ?? (order?.amount as number | undefined) ?? 100, currency: "INR", status, order_id: orderId, method: o.method ?? "upi",
      captured: status === "captured", amount_refunded: 0, refund_status: null, created_at: o.at ?? nowSeconds(), ...privateFields(),
    });
    if (order) order.status = status === "captured" ? "paid" : "attempted";
    return payments.get(id) as Rec & { id: string };
  };
  const refundRow = (paymentId: string, amount: number, receipt: string | null): FakeRefund => {
    const p = payments.get(paymentId)!;
    const r: FakeRefund = { id: newId("rfnd"), payment_id: paymentId, amount, status: pendingRefunds ? "pending" : "processed", receipt };
    refunds.push(r);
    p.amount_refunded = (p.amount_refunded as number) + amount;
    p.refund_status = (p.amount_refunded as number) >= (p.amount as number) ? "full" : "partial";
    if (p.refund_status === "full") p.status = "refunded";
    return r;
  };
  const wire = (r: FakeRefund): Rec => ({ entity: "refund", ...r, currency: "INR", notes: { by: "PRIVATE-note" }, acquirer_data: { arn: "PRIVATE-bank" } });

  const json = (status: number, body: unknown): Response => Response.json(body, { status });
  const bad = (description: string): Response => json(400, { error: { code: "BAD_REQUEST_ERROR", description: `${description} PRIVATE-error`, contact: "PRIVATE-contact" } });
  const collection = (all: Rec[], q: URLSearchParams, page = 10): Response => {
    const count = Math.min(Number(q.get("count") ?? page), 1000);
    const skip = Number(q.get("skip") ?? 0);
    const got = all.slice(skip, skip + count);
    return json(200, { entity: "collection", count: got.length, items: got });
  };

  function route(method: string, path: string, q: URLSearchParams, headers: Record<string, string>, body: string): Response {
    if (headers.authorization !== `Basic ${Buffer.from(`${secrets.keyId}:${secrets.keySecret}`).toString("base64")}`) return json(401, { error: { description: "PRIVATE-error" } });
    if (method === "POST" && path === "/v1/orders") {
      const b = JSON.parse(body) as { amount: number; receipt?: string };
      const order = { id: newId("order"), entity: "order", amount: b.amount, amount_paid: 0, amount_due: b.amount, currency: "INR", receipt: b.receipt ?? null, status: "created", notes: { by: "PRIVATE-note" } };
      orders.set(order.id, order);
      return json(200, order);
    }
    if (method === "GET" && path === "/v1/payments") {
      const from = Number(q.get("from") ?? 0);
      const to = Number(q.get("to") ?? Number.MAX_SAFE_INTEGER);
      return collection([...payments.values()].filter((p) => (p.created_at as number) >= from && (p.created_at as number) <= to), q);
    }
    const one = /^\/v1\/payments\/([^/]+)(\/refund|\/refunds)?$/.exec(path);
    if (one) {
      const p = payments.get(one[1]!);
      if (!p) return bad("The id provided does not exist");
      if (!one[2]) return json(200, p);
      if (method === "GET") return collection(refunds.filter((r) => r.payment_id === p.id).map(wire), q);
      const b = JSON.parse(body) as { amount: number; receipt?: string };
      const key = headers["x-refund-idempotency"];
      const seen = key ? idempotent.get(key) : undefined;
      if (seen) return seen.body === body ? json(200, wire(refunds.find((r) => r.id === seen.id)!)) : bad("The key was used with another request");
      if ((p.amount_refunded as number) + b.amount > (p.amount as number)) return bad("The payment has been fully refunded already.");
      const made = refundRow(p.id as string, b.amount, b.receipt ?? null);
      if (key) idempotent.set(key, { body, id: made.id });
      return json(200, wire(made));
    }
    const refund = /^\/v1\/refunds\/([^/]+)$/.exec(path);
    if (refund && method === "GET") {
      const r = refunds.find((x) => x.id === refund[1]);
      return r ? json(200, wire(r)) : bad("The id provided does not exist");
    }
    if (method === "GET" && path === "/v1/settlements/recon/combined") {
      const day = `${q.get("year")}-${String(q.get("month")).padStart(2, "0")}-${String(q.get("day")).padStart(2, "0")}`;
      return collection(settlementItems.filter((s) => s.day === day).map((s) => s.item), q, 10);
    }
    return json(404, { error: { description: "PRIVATE-error" } });
  }

  const fakeFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? init.body : "";
    calls.push({ method, path: url.pathname, search: url.search.slice(1), headers, body });
    if (isDown) throw new TypeError("fetch failed PRIVATE-error");
    if (next && next.path.test(url.pathname)) {
      const { status } = next;
      next = null;
      return json(status, { error: { description: "PRIVATE-error card 4111", contact: "PRIVATE-contact" } });
    }
    const response = route(method, url.pathname, url.searchParams, headers, body);
    if (lose && lose.test(url.pathname)) {
      lose = null;
      throw new TypeError("the answer was lost PRIVATE-error");
    }
    return response;
  };

  return {
    secrets, fetch: fakeFetch, calls, orders, payments, refunds, sign, signReturn,
    pay: (orderId: string | null, o: { id?: string; at?: number; amount?: number; method?: string } = {}) => addPayment(orderId, "captured", o),
    authorise: (orderId: string | null, o: { at?: number } = {}) => addPayment(orderId, "authorized", o),
    fail: (orderId: string | null, o: { id?: string; at?: number } = {}) => addPayment(orderId, "failed", o),
    capture: (paymentId: string) => Object.assign(payments.get(paymentId)!, { status: "captured", captured: true }),
    /** An authorisation nobody captured: the gateway gives the money back by itself. */
    expire: (paymentId: string) => {
      const p = payments.get(paymentId)!;
      return Object.assign(p, { status: "refunded", captured: false, amount_refunded: p.amount, refund_status: "full" });
    },
    patch: (paymentId: string, fields: Rec) => Object.assign(payments.get(paymentId)!, fields),
    /** A refund made from the gateway's own screen. */
    refundOutside: (paymentId: string, amount: number, receipt: string | null = null) => refundRow(paymentId, amount, receipt),
    finishRefund: (id: string, status: "processed" | "failed") => Object.assign(refunds.find((r) => r.id === id)!, { status }),
    refundsStayPending: (on: boolean) => { pendingRefunds = on; },
    /** Puts the payments and refunds named into the settlement report of a day. */
    settle(day: string, ids: string[]) {
      const settlementId = newId("setl");
      for (const id of ids) {
        const refund = refunds.find((r) => r.id === id);
        const p = payments.get(refund ? refund.payment_id : id)!;
        const amount = refund ? refund.amount : (p.amount as number);
        settlementItems.push({
          day,
          item: {
            entity_id: id, type: refund ? "refund" : "payment", debit: refund ? amount : 0, credit: refund ? 0 : amount, amount, fee: 0, tax: 0, settled: true,
            settled_at: nowSeconds(), settlement_id: settlementId, order_id: p.order_id, payment_id: refund ? refund.payment_id : null,
            card_network: "PRIVATE-card", card_issuer: "PRIVATE-bank", card_type: "PRIVATE-card", description: "PRIVATE-note", notes: { by: "PRIVATE-note" },
          },
        });
      }
    },
    /** An adjustment and a payment not settled yet: items the check never takes. */
    settlementNoise(day: string) {
      settlementItems.push({ day, item: { entity_id: "adj_1", type: "adjustment", amount: 1, settled: true, settled_at: nowSeconds(), settlement_id: "setl_x1", description: "PRIVATE-note" } });
      settlementItems.push({ day, item: { entity_id: "pay_later", type: "payment", amount: 1, settled: false, settled_at: null, settlement_id: null } });
    },
    loseAnswer: (path: RegExp) => { lose = path; },
    answerNext: (status: number, path = /./) => { next = { status, path }; },
    down: (on: boolean) => { isDown = on; },
    /** What the gateway would post to the webhook address. */
    webhook(event: string, paymentId: string) {
      const rawBody = Buffer.from(JSON.stringify({ entity: "event", account_id: "acc_fake", event, contains: ["payment"], payload: { payment: { entity: payments.get(paymentId) ?? { id: paymentId } } }, created_at: nowSeconds() }));
      return { rawBody, signature: sign(rawBody), eventId: newId("evt") };
    },
    /** What the gateway posts back to the callback address after a payment. */
    returnFields(paymentId: string): Record<string, string> {
      const orderId = String(payments.get(paymentId)?.order_id ?? "");
      return { razorpay_payment_id: paymentId, razorpay_order_id: orderId, razorpay_signature: signReturn(orderId, paymentId) };
    },
  };
}
export type FakeGateway = ReturnType<typeof fakeGateway>;

// ---- the stand-in on localhost ---------------------------------------------------------------------------------------------

const escape = (s: string): string => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const hidden = (fields: Record<string, string>): string => Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${escape(k)}" value="${escape(v)}">`).join("");

// The stand-in for the hosted checkout: pay, fail or go back, with no script. Pay and fail post to this server, which records the payment and
// answers 307, so the browser itself posts the same fields to the callback address, from another site, as it does after the real page.
function checkoutPage(fake: FakeGateway, form: URLSearchParams): string {
  const orderId = form.get("order_id") ?? "";
  const callback = form.get("callback_url") ?? "";
  const paymentId = newId("pay");
  const act = (outcome: "pay" | "fail") => `/__fake/${outcome}?order=${encodeURIComponent(orderId)}&payment=${paymentId}&callback=${encodeURIComponent(callback)}`;
  const success = { razorpay_payment_id: paymentId, razorpay_order_id: orderId, razorpay_signature: fake.signReturn(orderId, paymentId) };
  const failure = { "error[code]": "BAD_REQUEST_ERROR", "error[description]": "the payment failed", "error[metadata]": JSON.stringify({ payment_id: paymentId, order_id: orderId }) };
  const cancel = new URL(form.get("cancel_url") ?? callback, "http://localhost");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Test payment page</title></head><body>
<main><h1>Test payment page</h1><p>A stand-in for the payment gateway. No money moves.</p><p>${escape(form.get("description") ?? "")}: ${Number(form.get("amount") ?? 0) / 100} INR</p>
<form method="post" action="${escape(act("pay"))}">${hidden(success)}<button type="submit">Pay</button></form>
<form method="post" action="${escape(act("fail"))}">${hidden(failure)}<button type="submit">Fail</button></form>
<p><a href="${escape(cancel.href)}">Go back</a></p></main></body></html>`;
}

export async function startGatewayServer(o: { seed: string; port?: number }): Promise<{ url: string; fake: FakeGateway; server: Server; close: () => Promise<void> }> {
  const fake = fakeGateway(localGatewaySecrets(o.seed));
  const server = createServer((req, res) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const body = Buffer.concat(chunks).toString("utf8");
      const url = new URL(req.url ?? "/", "http://localhost");
      const send = (status: number, type: string, text: string, headers: Record<string, string> = {}) => {
        res.writeHead(status, { "content-type": type, ...headers });
        res.end(text);
      };
      if (req.method === "POST" && url.pathname === "/v1/checkout/embedded") return send(200, "text/html; charset=utf-8", checkoutPage(fake, new URLSearchParams(body)));
      const outcome = /^\/__fake\/(pay|fail)$/.exec(url.pathname)?.[1];
      if (req.method === "POST" && outcome) {
        const [orderId, paymentId, callback] = ["order", "payment", "callback"].map((k) => url.searchParams.get(k) ?? "");
        if (!fake.orders.has(orderId!)) return send(404, "text/plain", "no such order");
        if (outcome === "pay") fake.pay(orderId!, { id: paymentId! });
        else fake.fail(orderId!, { id: paymentId! });
        return send(307, "text/plain", "", { location: callback! });
      }
      const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, String(v)]));
      try {
        const answer = await fake.fetch(`http://localhost${url.pathname}${url.search}`, { method: req.method ?? "GET", headers, ...(body ? { body } : {}) });
        send(answer.status, "application/json", await answer.text());
      } catch {
        res.destroy();
      }
    })();
  });
  await new Promise<void>((resolve) => server.listen(o.port ?? 0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : o.port;
  return { url: `http://localhost:${port}`, fake, server, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}
