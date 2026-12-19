import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { FakeSmsGateway, InMemoryOtpGate } from "./fakes";
import { hashIdentifier } from "./otp-policy";
import { handleSendSmsHook, signWebhook, verifyWebhook } from "./send-sms-hook";
import { OtpSmsSender } from "./sms-adapter";

const SECRET_BYTES = Buffer.from("a-test-signing-secret-of-32-bytes!!");
const SECRET = `v1,whsec_${SECRET_BYTES.toString("base64")}`;
const NOW = 1_800_000_000;
const body = JSON.stringify({ user: { id: "u1", phone: "919876543210" }, sms: { otp: "482913", phone: "919876543210" } });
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
    for (const b of [JSON.stringify({}), JSON.stringify({ user: { phone: "919876543210" } }), JSON.stringify({ user: { phone: "919876543210", new_phone: "919812300002" }, sms: { otp: "482913" } }), JSON.stringify({ user: { phone: "14155550100" }, sms: { otp: "482913" } }), "not json"]) {
      expect(await s.call(b, headers(b))).toMatchObject({ status: 400 });
    }
    expect(s.gateway.attempts).toBe(0);
  });

  // Supabase Auth names the number being confirmed in sms.phone. For a phone change that is the NEW number, while
  // user.phone is still the old one. Sending to user.phone would let a signed-in phone account take over any number.
  it("refuses a phone change: the number being confirmed differs from the account's number, and nothing is spent or sent", async () => {
    const s = setup();
    await s.allow("+919876500001");
    await s.allow("+919812300002");
    const change = JSON.stringify({ user: { id: "u1", phone: "919876500001" }, sms: { otp: "482913", phone: "919812300002" } });
    expect(await s.call(change, headers(change))).toMatchObject({ status: 400, body: { error: { http_code: 400 } } });
    expect(s.gateway.attempts).toBe(0);
    // Neither ticket was spent: each number can still sign in by itself.
    const own = JSON.stringify({ user: { id: "u1", phone: "919876500001" }, sms: { otp: "111111", phone: "+919876500001" } });
    expect(await s.call(own, headers(own))).toEqual({ status: 200, body: {} });
    expect(s.gateway.delivered.map((d) => d.to)).toEqual(["+919876500001"]);
  });

  it("sends to and spends the ticket of sms.phone, in either spelling of the same number", async () => {
    for (const spelled of ["919876543210", "+919876543210", "9876543210"]) {
      const s = setup();
      await s.allow();
      const b = JSON.stringify({ user: { id: "u1", phone: "919876543210" }, sms: { otp: "482913", phone: spelled } });
      expect(await s.call(b, headers(b)), spelled).toEqual({ status: 200, body: {} });
      expect(s.gateway.delivered.map((d) => d.to), spelled).toEqual(["+919876543210"]);
    }
  });

  it("uses sms.phone when the account has no phone yet, and refuses a sms.phone that is not an Indian mobile", async () => {
    const s = setup();
    await s.allow("+919812300002");
    const fresh = JSON.stringify({ user: { id: "u1" }, sms: { otp: "482913", phone: "919812300002" } });
    expect(await s.call(fresh, headers(fresh))).toEqual({ status: 200, body: {} });
    expect(s.gateway.delivered.map((d) => d.to)).toEqual(["+919812300002"]);
    for (const bad of [{ phone: "14155550100" }, { phone: 9812300002 }, { phone: "" }]) {
      const b = JSON.stringify({ user: { id: "u1", phone: "919812300002" }, sms: { otp: "482913", ...bad } });
      expect(await s.call(b, headers(b)), JSON.stringify(bad)).toMatchObject({ status: 400 });
    }
    expect(s.gateway.delivered).toHaveLength(1);
  });

  it("reports a gateway failure to Supabase Auth, not as a success", async () => {
    const gateway = new FakeSmsGateway({ registered: {} });
    const gate = new InMemoryOtpGate(() => NOW * 1000);
    const sender = new OtpSmsSender({ gateway, senderId: "NWAGEC", templateId: "1107160000000000001", templateText: TEMPLATE });
    await gate.gate("sms", hashIdentifier("hs", "+919876543210"), "ip");
    const res = await handleSendSmsHook({ rawBody: body, headers: headers(body), secret: SECRET, nowSeconds: NOW, gate, sender, hashSecret: "hs" });
    expect(res).toMatchObject({ status: 502, body: { error: { http_code: 502 } } });
  });

  // R1-M10: when the SMS operator does not take the code, the same code may go out on WhatsApp (an approved authentication template).
  describe("the WhatsApp fallback", () => {
    const failing = async (fallback?: { sendOtp(phone: string, code: string): Promise<boolean> }) => {
      const gateway = new FakeSmsGateway({ registered: {} });
      const gate = new InMemoryOtpGate(() => NOW * 1000);
      const sender = new OtpSmsSender({ gateway, senderId: "NWAGEC", templateId: "1107160000000000001", templateText: TEMPLATE });
      await gate.gate("sms", hashIdentifier("hs", "+919876543210"), "ip");
      return handleSendSmsHook({ rawBody: body, headers: headers(body), secret: SECRET, nowSeconds: NOW, gate, sender, hashSecret: "hs", ...(fallback ? { fallback } : {}) });
    };
    it("sends the code on WhatsApp when the SMS fails, and answers 200", async () => {
      const sent: string[][] = [];
      const res = await failing({ sendOtp: async (p, c) => (sent.push([p, c]), true) });
      expect(res).toEqual({ status: 200, body: {} });
      expect(sent).toEqual([["+919876543210", "482913"]]);
    });
    it("still answers 502 when there is nothing to fall back to, or the fallback fails", async () => {
      expect(await failing()).toMatchObject({ status: 502 });
      expect(await failing({ sendOtp: async () => false })).toMatchObject({ status: 502 });
      expect(await failing({ sendOtp: async () => { throw new Error("down"); } })).toMatchObject({ status: 502 });
    });
    it("notes on the request that the code went on WhatsApp, so the sign-in screen can say so, and only then", async () => {
      const gateway = new FakeSmsGateway({ registered: {} });
      let clock = NOW * 1000;
      const gate = new InMemoryOtpGate(() => clock);
      const sender = new OtpSmsSender({ gateway, senderId: "NWAGEC", templateId: "1107160000000000001", templateText: TEMPLATE });
      const id = hashIdentifier("hs", "+919876543210");
      const run = async (fallback?: { sendOtp(phone: string, code: string): Promise<boolean> }, g: InMemoryOtpGate = gate) => {
        clock += 60_000; // past the cooldown between two requests for one number
        await g.gate("sms", id, "ip");
        return handleSendSmsHook({ rawBody: body, headers: headers(body), secret: SECRET, nowSeconds: NOW, gate: g, sender, hashSecret: "hs", ...(fallback ? { fallback } : {}) });
      };
      expect(await run({ sendOtp: async () => false })).toMatchObject({ status: 502 });
      expect(await gate.via(id)).toBeNull();
      expect(await run({ sendOtp: async () => true })).toEqual({ status: 200, body: {} });
      expect(await gate.via(id)).toBe("whatsapp");
      // Another number's screen is not touched.
      expect(await gate.via(hashIdentifier("hs", "+919800000001"))).toBeNull();
      // A noting that fails changes nothing for the person: the code went out, so the answer is still 200.
      const broken = new InMemoryOtpGate(() => clock);
      broken.markWhatsApp = async () => { throw new Error("down"); };
      expect(await run({ sendOtp: async () => true }, broken)).toEqual({ status: 200, body: {} });
    });
    it("leaves the note empty when the SMS goes out", async () => {
      const gateway = new FakeSmsGateway({ registered: { "1107160000000000001": TEMPLATE } });
      const gate = new InMemoryOtpGate(() => NOW * 1000);
      const sender = new OtpSmsSender({ gateway, senderId: "NWAGEC", templateId: "1107160000000000001", templateText: TEMPLATE });
      await gate.gate("sms", hashIdentifier("hs", "+919876543210"), "ip");
      expect(await handleSendSmsHook({ rawBody: body, headers: headers(body), secret: SECRET, nowSeconds: NOW, gate, sender, hashSecret: "hs", fallback: { sendOtp: async () => true } })).toEqual({ status: 200, body: {} });
      expect(await gate.via(hashIdentifier("hs", "+919876543210"))).toBeNull();
    });
    it("is not used when the SMS goes out", async () => {
      const gateway = new FakeSmsGateway({ registered: { "1107160000000000001": TEMPLATE } });
      const gate = new InMemoryOtpGate(() => NOW * 1000);
      const sender = new OtpSmsSender({ gateway, senderId: "NWAGEC", templateId: "1107160000000000001", templateText: TEMPLATE });
      await gate.gate("sms", hashIdentifier("hs", "+919876543210"), "ip");
      let used = false;
      const res = await handleSendSmsHook({ rawBody: body, headers: headers(body), secret: SECRET, nowSeconds: NOW, gate, sender, hashSecret: "hs", fallback: { sendOtp: async () => ((used = true), true) } });
      expect(res).toEqual({ status: 200, body: {} });
      expect(used).toBe(false);
    });
  });
});
