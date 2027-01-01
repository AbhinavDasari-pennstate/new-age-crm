import { randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { RazorpayGateway } from "./gateway";
import { localGatewaySecrets } from "./runtime";
import { fakeApi } from "./test-data";
import { fakeGateway, PRIVATE_MARKERS } from "./test-support";
import { handlePaymentWebhook } from "./webhook";

const secrets = localGatewaySecrets(randomBytes(8).toString("hex"));
const setup = () => {
  const fake = fakeGateway(secrets);
  const gateway = new RazorpayGateway({ baseUrl: "http://127.0.0.1:1", ...secrets, fetch: fake.fetch });
  const api = fakeApi();
  return { fake, gateway, api };
};

describe("the payment webhook", () => {
  const paid = async () => {
    const s = setup();
    const order = await s.gateway.createOrder(5000, randomUUID().replaceAll("-", ""));
    return { ...s, payment: s.fake.pay(order.id) };
  };

  it("stores a signed payment event once, ids only", async () => {
    const { fake, gateway, api, payment } = await paid();
    for (const event of ["payment.authorized", "payment.captured", "payment.failed"]) {
      const hook = fake.webhook(event, payment.id);
      expect(await handlePaymentWebhook({ gateway, api, rawBody: hook.rawBody, signature: hook.signature, eventId: hook.eventId })).toEqual({ status: 200 });
    }
    expect(api.calls.map((c) => c[0])).toEqual(["storeEvent", "storeEvent", "storeEvent"]);
    expect(api.calls.map((c) => c[2])).toEqual([payment.id, payment.id, payment.id]);
    for (const m of PRIVATE_MARKERS) expect(JSON.stringify(api.calls)).not.toContain(m);
  });

  it("refuses a forged or unsigned event before reading it, and stores nothing", async () => {
    const { fake, gateway, api, payment } = await paid();
    const hook = fake.webhook("payment.captured", payment.id);
    for (const signature of [null, "", "0".repeat(64), hook.signature.replace(/.$/, (c) => (c === "0" ? "1" : "0"))]) {
      expect(await handlePaymentWebhook({ gateway, api, rawBody: hook.rawBody, signature, eventId: hook.eventId })).toEqual({ status: 401 });
    }
    expect(await handlePaymentWebhook({ gateway, api, rawBody: Buffer.from("not json"), signature: "0".repeat(64), eventId: hook.eventId })).toEqual({ status: 401 });
    expect(api.calls).toEqual([]);
  });

  it("is 400 for signed text that is not a JSON object", async () => {
    const { fake, gateway, api } = setup();
    for (const text of ["not json", "[1]", "null", "3"]) {
      const raw = Buffer.from(text);
      expect(await handlePaymentWebhook({ gateway, api, rawBody: raw, signature: fake.sign(raw), eventId: "evt_1" })).toEqual({ status: 400 });
    }
    expect(api.calls).toEqual([]);
  });

  it("answers 200 and keeps nothing for any other event, or one without a usable id", async () => {
    const { fake, gateway, api, payment } = await paid();
    const other = fake.webhook("refund.processed", payment.id);
    expect(await handlePaymentWebhook({ gateway, api, rawBody: other.rawBody, signature: other.signature, eventId: other.eventId })).toEqual({ status: 200 });
    const hook = fake.webhook("payment.captured", payment.id);
    expect(await handlePaymentWebhook({ gateway, api, rawBody: hook.rawBody, signature: hook.signature, eventId: null })).toEqual({ status: 200 });
    expect(await handlePaymentWebhook({ gateway, api, rawBody: hook.rawBody, signature: hook.signature, eventId: "x".repeat(101) })).toEqual({ status: 200 });
    for (const bad of ["order_1", "pay_1/x", 7, null]) {
      const raw = Buffer.from(JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: bad } } } }));
      expect(await handlePaymentWebhook({ gateway, api, rawBody: raw, signature: fake.sign(raw), eventId: "evt_2" })).toEqual({ status: 200 });
    }
    expect(api.calls).toEqual([]);
  });

  it("is 503 when it cannot be stored, so the gateway sends it again", async () => {
    const { fake, gateway, api, payment } = await paid();
    api.fail.add("storeEvent");
    const hook = fake.webhook("payment.captured", payment.id);
    expect(await handlePaymentWebhook({ gateway, api, rawBody: hook.rawBody, signature: hook.signature, eventId: hook.eventId })).toEqual({ status: 503 });
  });
});
