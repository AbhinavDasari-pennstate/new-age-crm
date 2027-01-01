import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GatewayError, RazorpayGateway } from "./gateway";
import { localGatewaySecrets } from "./runtime";
import { fakeGateway, PRIVATE_MARKERS } from "./test-support";

// The gateway client against the in-memory stand-in: what goes out, what comes in, what may never come through.
const seed = randomBytes(8).toString("hex");
const secrets = localGatewaySecrets(seed);
const setup = () => {
  const fake = fakeGateway(secrets);
  const gateway = new RazorpayGateway({ baseUrl: "http://127.0.0.1:1", ...secrets, fetch: fake.fetch });
  return { fake, gateway };
};
const noLeak = (value: unknown) => {
  const text = value instanceof Error ? `${value.message} ${value.stack ?? ""} ${JSON.stringify(value)} ${String((value as { cause?: unknown }).cause ?? "")}` : JSON.stringify(value);
  for (const m of PRIVATE_MARKERS) expect(text).not.toContain(m);
};
const failure = async (p: Promise<unknown>): Promise<GatewayError> => {
  const e = await p.then(() => { throw new Error("it did not fail"); }, (x: unknown) => x);
  expect(e).toBeInstanceOf(GatewayError);
  return e as GatewayError;
};

describe("orders and payments", () => {
  it("makes an order for the amount, with our receipt, and reads only its id, amount and status", async () => {
    const { fake, gateway } = setup();
    const receipt = randomUUID().replaceAll("-", "");
    const order = await gateway.createOrder(100000, receipt);
    expect(order).toEqual({ id: expect.stringMatching(/^order_[A-Za-z0-9]+$/), amount: 100000, status: "created" });
    const sent = fake.calls.at(-1)!;
    expect(sent.method).toBe("POST");
    expect(sent.path).toBe("/v1/orders");
    expect(JSON.parse(sent.body)).toEqual({ amount: 100000, currency: "INR", receipt });
    expect(sent.headers.authorization).toBe(`Basic ${Buffer.from(`${secrets.keyId}:${secrets.keySecret}`).toString("base64")}`);
  });

  it("keeps the nine allowed keys of a payment and drops everything about the payer", async () => {
    const { fake, gateway } = setup();
    const order = await gateway.createOrder(5000, "r1");
    const paid = fake.pay(order.id);
    const p = await gateway.fetchPayment(paid.id);
    expect(Object.keys(p).sort()).toEqual(["amount", "amount_refunded", "captured", "created_at", "currency", "id", "method", "order_id", "status"]);
    expect(p).toMatchObject({ id: paid.id, order_id: order.id, amount: 5000, status: "captured", method: "upi", captured: true });
    noLeak(p);
    noLeak(await gateway.listPayments(0, 4_000_000_000));
  });

  it("drops a method that does not look like one, and a payment that does not fit is an error with no text in it", async () => {
    const { fake, gateway } = setup();
    const paid = fake.pay((await gateway.createOrder(5000, "r1")).id);
    fake.patch(paid.id, { method: "vpa: someone@bank" });
    expect((await gateway.fetchPayment(paid.id)).method).toBeNull();
    fake.patch(paid.id, { status: "PRIVATE-card-4111" });
    const e = await failure(gateway.fetchPayment(paid.id));
    expect(e).toMatchObject({ code: "bad_answer", retry: true });
    noLeak(e);
  });

  it("lists every page", async () => {
    const { fake, gateway } = setup();
    const order = await gateway.createOrder(100, "r1");
    for (let i = 0; i < 230; i += 1) fake.pay(order.id);
    expect(await gateway.listPayments(0, 4_000_000_000)).toHaveLength(230);
    expect(fake.calls.filter((c) => c.path === "/v1/payments").length).toBe(3);
  });

  it("refuses an id of the wrong shape before it goes into an address", async () => {
    const { fake, gateway } = setup();
    for (const id of ["pay_1/../orders", "order_1", "pay_", "pay_1?x=1", ""]) {
      expect(await failure(gateway.fetchPayment(id))).toMatchObject({ code: "bad_id", retry: false });
    }
    expect(await failure(gateway.fetchRefund("pay_1"))).toMatchObject({ code: "bad_id" });
    expect(await failure(gateway.refund("x", 1, randomUUID()))).toMatchObject({ code: "bad_id" });
    expect(await failure(gateway.refundsOf("pay_a b"))).toMatchObject({ code: "bad_id" });
    expect(fake.calls).toHaveLength(0);
  });
});

describe("errors", () => {
  it.each([[400, false], [401, false], [404, false], [409, true], [429, true], [500, true], [502, true]])("an answer of %i is a code and retry %s, never the gateway's words", async (status, retry) => {
    const { fake, gateway } = setup();
    fake.answerNext(status);
    const e = await failure(gateway.createOrder(100, "r1"));
    expect(e).toMatchObject({ code: `http_${status}`, retry });
    expect(e.message).toBe(`gateway http_${status}`);
    expect((e as { cause?: unknown }).cause).toBeUndefined();
    noLeak(e);
  });

  it("a gateway that is down, or answers something that is not JSON, is retried", async () => {
    const { fake, gateway } = setup();
    fake.down(true);
    const e = await failure(gateway.fetchPayment("pay_abc"));
    expect(e).toMatchObject({ code: "unreachable", retry: true });
    noLeak(e);
    fake.down(false);
    const plain = new RazorpayGateway({ baseUrl: "http://127.0.0.1:1", ...secrets, fetch: async () => new Response("<html>card 4111 PRIVATE-card</html>") });
    const bad = await failure(plain.fetchPayment("pay_abc"));
    expect(bad).toMatchObject({ code: "bad_answer", retry: true });
    noLeak(bad);
  });

  it("gives up after its timeout", async () => {
    const slow: typeof fetch = (_u, init) => new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)));
    const g = new RazorpayGateway({ baseUrl: "http://127.0.0.1:1", ...secrets, fetch: slow, timeoutMs: 20 });
    expect(await failure(g.fetchPayment("pay_abc"))).toMatchObject({ code: "timeout", retry: true });
  });
});

describe("refunds", () => {
  it("sends the same body with the row id as receipt and key, and gets the same refund again", async () => {
    const { fake, gateway } = setup();
    const paid = fake.pay((await gateway.createOrder(5000, "r1")).id);
    const row = randomUUID();
    const first = await gateway.refund(paid.id, 5000, row);
    const again = await gateway.refund(paid.id, 5000, row);
    expect(again).toEqual(first);
    expect(first).toEqual({ id: expect.stringMatching(/^rfnd_/), payment_id: paid.id, amount: 5000, status: "processed", receipt: row });
    const sent = fake.calls.filter((c) => c.path === `/v1/payments/${paid.id}/refund`);
    expect(sent.map((c) => c.headers["x-refund-idempotency"])).toEqual([row, row]);
    expect(sent[0]!.body).toBe(sent[1]!.body);
    expect(JSON.parse(sent[0]!.body)).toEqual({ amount: 5000, speed: "normal", receipt: row });
    expect(fake.refunds).toHaveLength(1);
    noLeak(first);
    expect(await gateway.refundsOf(paid.id)).toEqual([first]);
    expect(await gateway.fetchRefund(first.id)).toEqual(first);
  });

  it("keeps a receipt only when it is one of our row ids", async () => {
    const { fake, gateway } = setup();
    const paid = fake.pay((await gateway.createOrder(5000, "r1")).id);
    fake.refundOutside(paid.id, 100, "PRIVATE-note by the accountant");
    expect((await gateway.refundsOf(paid.id))[0]!.receipt).toBeNull();
  });
});

describe("settlements", () => {
  it("keeps the settled payment and refund items with their five keys, across pages", async () => {
    const { fake, gateway } = setup();
    const order = await gateway.createOrder(1000, "r1");
    const paid = fake.pay(order.id);
    const refund = fake.refundOutside(paid.id, 400);
    fake.settle("2027-03-04", [paid.id, refund.id]);
    fake.settlementNoise("2027-03-04");
    const items = await gateway.settlements("2027-03-04");
    expect(items).toEqual([
      { type: "payment", payment_ref: paid.id, amount_paise: 1000, settled_at: expect.any(Number), settlement_id: expect.stringMatching(/^setl_/) },
      { type: "refund", payment_ref: paid.id, amount_paise: 400, settled_at: expect.any(Number), settlement_id: expect.stringMatching(/^setl_/) },
    ]);
    noLeak(items);
    expect(fake.calls.at(-1)!.search).toContain("year=2027&month=3&day=4");
  });
});

describe("signatures and the checkout", () => {
  const sign = (secret: string, body: string | Buffer) => createHmac("sha256", secret).update(body).digest("hex");

  it("takes a webhook signed over the exact bytes, and refuses anything else without an error", () => {
    const { gateway } = setup();
    const raw = Buffer.from('{"event":"payment.captured",  "a":"\u00e9"}', "utf8");
    const good = sign(secrets.webhookSecret, raw);
    expect(gateway.verifyWebhook(raw, good)).toBe(true);
    expect(gateway.verifyWebhook(raw, good.toUpperCase())).toBe(true);
    expect(gateway.verifyWebhook(Buffer.from(raw.toString() + " "), good)).toBe(false);
    for (const bad of [null, undefined, "", "a", good.slice(1), `${good}0`, "z".repeat(64), sign(secrets.keySecret, raw)]) expect(gateway.verifyWebhook(raw, bad)).toBe(false);
  });

  it("takes a return signed over order|payment with the key secret", () => {
    const { gateway } = setup();
    const good = sign(secrets.keySecret, "order_A|pay_B");
    expect(gateway.verifyReturn("order_A", "pay_B", good)).toBe(true);
    expect(gateway.verifyReturn("order_A", "pay_C", good)).toBe(false);
    expect(gateway.verifyReturn("order_A", "pay_B", sign(secrets.webhookSecret, "order_A|pay_B"))).toBe(false);
    expect(gateway.verifyReturn("order_A", "pay_B", null)).toBe(false);
    expect(gateway.verifyReturn(null, null, good)).toBe(false);
  });

  it("gives the hosted page its fields and nothing about the person", () => {
    const { gateway } = setup();
    const c = gateway.checkout({ orderId: "order_A", amountPaise: 5000, name: "New Age", description: "Application fee", callbackUrl: "https://a.example/cb", cancelUrl: "https://a.example/no" });
    expect(c).toEqual({
      action: "http://127.0.0.1:1/v1/checkout/embedded",
      fields: { key_id: secrets.keyId, order_id: "order_A", amount: "5000", currency: "INR", name: "New Age", description: "Application fee", callback_url: "https://a.example/cb", cancel_url: "https://a.example/no" },
    });
    expect(JSON.stringify(c)).not.toContain(secrets.keySecret);
  });
});
