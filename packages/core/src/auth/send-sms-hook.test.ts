import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { FakeSmsGateway, InMemoryOtpGate } from "./fakes";
import { hashIdentifier } from "./otp-policy";
import { handleSendSmsHook, signWebhook, verifyWebhook } from "./send-sms-hook";
import { OtpSmsSender } from "./sms-adapter";

const SECRET_BYTES = Buffer.from("a-test-signing-secret-of-32-bytes!!");
const SECRET = `v1,whsec_${SECRET_BYTES.toString("base64")}`;
const NOW = 1_800_000_000;
const body = JSON.stringify({ user: { id: "u1", phone: "919876543210" }, sms: { otp: "482913" } });
const headers = (b: string, id = "msg_1", ts = NOW) => ({ "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": signWebhook(SECRET, id, ts, b) });

describe("Standard Webhooks signatures", () => {
  it("accepts a correctly signed, fresh request", () => {
    expect(verifyWebhook({ secret: SECRET, rawBody: body, headers: headers(body), nowSeconds: NOW })).toBe(true);
  });
  it("matches an independently computed signature", () => {
    const expected = createHmac("sha256", SECRET_BYTES).update(`msg_1.${NOW}.${body}`).digest("base64");
    expect(headers(body)["webhook-signature"]).toBe(`v1,${expected}`);
  });
  it("accepts any of several space-separated signatures", () => {
    const h = { ...headers(body), "webhook-signature": `v1,AAAA ${headers(body)["webhook-signature"]}` };
    expect(verifyWebhook({ secret: SECRET, rawBody: body, headers: h, nowSeconds: NOW })).toBe(true);
  });
  it("refuses a changed body, another secret, a missing or malformed header", () => {
    const good = headers(body);
    expect(verifyWebhook({ secret: SECRET, rawBody: body.replace("482913", "000000"), headers: good, nowSeconds: NOW })).toBe(false);
    expect(verifyWebhook({ secret: `v1,whsec_${Buffer.from("another-secret-another-secret-12").toString("base64")}`, rawBody: body, headers: good, nowSeconds: NOW })).toBe(false);
    expect(verifyWebhook({ secret: SECRET, rawBody: body, headers: {}, nowSeconds: NOW })).toBe(false);
    expect(verifyWebhook({ secret: SECRET, rawBody: body, headers: { ...good, "webhook-signature": "v1,!!!" }, nowSeconds: NOW })).toBe(false);
    expect(verifyWebhook({ secret: SECRET, rawBody: body, headers: { ...good, "webhook-timestamp": "soon" }, nowSeconds: NOW })).toBe(false);
  });
  it("refuses a request older or newer than five minutes", () => {
    expect(verifyWebhook({ secret: SECRET, rawBody: body, headers: headers(body, "m", NOW - 301), nowSeconds: NOW })).toBe(false);
    expect(verifyWebhook({ secret: SECRET, rawBody: body, headers: headers(body, "m", NOW + 301), nowSeconds: NOW })).toBe(false);
    expect(verifyWebhook({ secret: SECRET, rawBody: body, headers: headers(body, "m", NOW - 299), nowSeconds: NOW })).toBe(true);
  });
  it("refuses everything when no secret is configured", () => {
    expect(verifyWebhook({ secret: "", rawBody: body, headers: headers(body), nowSeconds: NOW })).toBe(false);
  });
});

describe("the Send SMS hook", () => {
  const TEMPLATE = "{#var#} is your New Age verification code. Do not share it with anyone.";
  function setup() {
    const gateway = new FakeSmsGateway({ registered: { "1107160000000000001": TEMPLATE } });
    const gate = new InMemoryOtpGate(() => NOW * 1000);
    const sender = new OtpSmsSender({ gateway, senderId: "NWAGEC", templateId: "1107160000000000001", templateText: TEMPLATE });
    const call = (b = body, h = headers(b)) => handleSendSmsHook({ rawBody: b, headers: h, secret: SECRET, nowSeconds: NOW, gate, sender, hashSecret: "hs" });
    const allow = (phone = "+919876543210") => gate.gate("sms", hashIdentifier("hs", phone), "ip-hash");
    return { gateway, gate, call, allow };
  }

  it("sends the code once for a request the gate let through", async () => {
    const s = setup();
    await s.allow();
    expect(await s.call()).toEqual({ status: 200, body: {} });
    expect(s.gateway.delivered.map((d) => d.text)).toEqual(["482913 is your New Age verification code. Do not share it with anyone."]);
    expect(await s.call()).toMatchObject({ status: 429 });
    expect(s.gateway.delivered).toHaveLength(1);
  });

  it("sends nothing for a request that skipped the gate (a direct call to Supabase Auth)", async () => {
    const s = setup();
    const res = await s.call();
    expect(res).toMatchObject({ status: 429, body: { error: { http_code: 429 } } });
    expect(s.gateway.attempts).toBe(0);
  });

  it("sends nothing for a ticket held by another number", async () => {
    const s = setup();
    await s.allow("+919000000001");
    expect(await s.call()).toMatchObject({ status: 429 });
    expect(s.gateway.attempts).toBe(0);
  });

  it("refuses a request that is not signed by Supabase Auth, before touching the gate", async () => {
    const s = setup();
    await s.allow();
    expect(await s.call(body, { ...headers(body), "webhook-signature": "v1,bad" })).toMatchObject({ status: 401 });
    expect(s.gateway.attempts).toBe(0);
    expect(await s.call()).toEqual({ status: 200, body: {} }); // the ticket was still there
  });

  it("refuses a body that has no phone or code, and a number that is not Indian", async () => {
    const s = setup();
    await s.allow();
    for (const b of [JSON.stringify({}), JSON.stringify({ user: { phone: "919876543210" } }), JSON.stringify({ user: { phone: "14155550100" }, sms: { otp: "482913" } }), "not json"]) {
      expect(await s.call(b, headers(b))).toMatchObject({ status: 400 });
    }
    expect(s.gateway.attempts).toBe(0);
  });

  it("reports a gateway failure to Supabase Auth, not as a success", async () => {
    const gateway = new FakeSmsGateway({ registered: {} });
    const gate = new InMemoryOtpGate(() => NOW * 1000);
    const sender = new OtpSmsSender({ gateway, senderId: "NWAGEC", templateId: "1107160000000000001", templateText: TEMPLATE });
    await gate.gate("sms", hashIdentifier("hs", "+919876543210"), "ip");
    const res = await handleSendSmsHook({ rawBody: body, headers: headers(body), secret: SECRET, nowSeconds: NOW, gate, sender, hashSecret: "hs" });
    expect(res).toMatchObject({ status: 502, body: { error: { http_code: 502 } } });
  });
});
