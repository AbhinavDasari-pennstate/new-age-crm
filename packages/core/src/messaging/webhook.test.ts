import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verhoeffCheckDigit } from "../aadhaar";
import { LocalProvider, whatsappMessageBody, whatsappStatusBody } from "./local-provider";
import { StubApi, testCrypto, testSecret } from "./test-support";
import { handleMessagingWebhook } from "./webhook";

const NOW = 1_800_000_000;

async function setup() {
  const c = await testCrypto();
  const secret = testSecret();
  const local = new LocalProvider({ webhookSecret: secret });
  const providers = local.providers();
  const api = new StubApi();
  const call = (channel: "whatsapp" | "sms" | "email", rawBody: string, headers: Record<string, string | undefined>) =>
    handleMessagingWebhook({ channel, codec: providers.webhooks[channel]!, rawBody, headers, nowSeconds: NOW, env: c.env, bidx: c.bidx, api });
  return { c, secret, local, api, call };
}

const message = (id = "wamid.A1", text = "Is the hostel open?") => whatsappMessageBody({ from: "+919876543210", id, text, at: NOW });

describe("the WhatsApp webhook", () => {
  it("stores a signed message once, encrypted, and answers 200", async () => {
    const s = await setup();
    const body = message();
    const r = await s.call("whatsapp", body, s.local.signWhatsApp(body));
    expect(r).toEqual({ status: 200, stored: 1, duplicates: 0 });
    const row = s.api.stored[0]!;
    expect(row).toMatchObject({ provider: "whatsapp", event_id: "wamid.A1", kind: "message", phone_bidx: s.c.bidx.phone("+919876543210") });
    // The row holds neither the number nor the words, only ciphertext bound to its own id.
    expect(Buffer.from(row.payload_enc, "hex").toString("latin1")).not.toMatch(/9876543210|hostel/);
    expect(JSON.parse(await s.c.env.decrypt(Buffer.from(row.payload_enc, "hex"), { field: "inbound_event", subjectId: row.id }))).toMatchObject({ kind: "message", text: "Is the hostel open?", from: "+919876543210" });
    await expect(s.c.env.decrypt(Buffer.from(row.payload_enc, "hex"), { field: "inbound_event", subjectId: "00000000-0000-4000-8000-000000000000" })).rejects.toThrow();
  });

  it("keeps no Aadhaar number a person writes, not even in the encrypted raw event (blueprint C-4)", async () => {
    const s = await setup();
    const number = "23456789012" + verhoeffCheckDigit("23456789012");
    const text = `my aadhaar ${number.slice(0, 4)} ${number.slice(4, 8)} ${number.slice(8)} for the form`;
    const raw = message("wamid.AAD", text);
    expect((await s.call("whatsapp", raw, s.local.signWhatsApp(raw))).status).toBe(200);
    const row = s.api.stored[0]!;
    const opened = await s.c.env.decrypt(Buffer.from(row.payload_enc, "hex"), { field: "inbound_event", subjectId: row.id });
    expect(opened).not.toContain(number);
    expect(JSON.parse(opened)).toMatchObject({ kind: "message", text: "my aadhaar [Aadhaar removed] for the form" });
  });

  it("delivered five times is stored once", async () => {
    const s = await setup();
    const body = message();
    const results = await Promise.all(Array.from({ length: 5 }, () => s.call("whatsapp", body, s.local.signWhatsApp(body))));
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(s.api.stored).toHaveLength(1);
    expect(results.reduce((n, r) => n + (r.stored ?? 0), 0)).toBe(1);
  });

  it("refuses a request that is not signed, signed with another secret, or changed after signing, and stores nothing", async () => {
    const s = await setup();
    const body = message();
    const other = new LocalProvider({ webhookSecret: testSecret() });
    expect(await s.call("whatsapp", body, {})).toEqual({ status: 401 });
    expect(await s.call("whatsapp", body, other.signWhatsApp(body))).toEqual({ status: 401 });
    expect(await s.call("whatsapp", body.replace("hostel", "fees"), s.local.signWhatsApp(body))).toEqual({ status: 401 });
    expect(await s.call("whatsapp", body, { "x-hub-signature-256": "sha1=" + s.local.signWhatsApp(body)["x-hub-signature-256"]!.slice(7) })).toEqual({ status: 401 });
    expect(await s.call("whatsapp", body, { "x-hub-signature-256": "sha256=" })).toEqual({ status: 401 });
    expect(s.api.stored).toEqual([]);
    expect(s.api.calls).toEqual([]);
  });

  it("signs the way the Cloud API does: HMAC-SHA256 of the raw body, in hex, under the app secret", async () => {
    const s = await setup();
    const body = message();
    expect(s.local.signWhatsApp(body)["x-hub-signature-256"]).toBe(`sha256=${createHmac("sha256", s.secret).update(body).digest("hex")}`);
  });

  it("answers 400 to a signed body it cannot read, and 503 when it cannot store, so the provider tries again", async () => {
    const s = await setup();
    const junk = "not json";
    expect(await s.call("whatsapp", junk, s.local.signWhatsApp(junk))).toEqual({ status: 400 });
    const body = message();
    s.api.storeFails = true;
    expect(await s.call("whatsapp", body, s.local.signWhatsApp(body))).toEqual({ status: 503 });
  });

  it("stores delivery reports as events with no number", async () => {
    const s = await setup();
    const body = whatsappStatusBody({ id: "wamid.OUT1", status: "delivered", at: NOW });
    expect(await s.call("whatsapp", body, s.local.signWhatsApp(body))).toMatchObject({ status: 200, stored: 1 });
    expect(s.api.stored[0]).toMatchObject({ kind: "status", event_id: "wamid.OUT1:delivered", phone_bidx: null });
  });

  it("answers 200 and stores nothing for a signed body with nothing in it", async () => {
    const s = await setup();
    const body = JSON.stringify({ object: "whatsapp_business_account", entry: [] });
    expect(await s.call("whatsapp", body, s.local.signWhatsApp(body))).toEqual({ status: 200, stored: 0, duplicates: 0 });
  });

  it("never touches the database before the signature is good", async () => {
    const s = await setup();
    s.api.failing.add("storeEvents");
    expect(await s.call("whatsapp", message(), { "x-hub-signature-256": "sha256=00" })).toEqual({ status: 401 });
    expect(s.api.calls).toEqual([]);
  });
});

describe("the SMS and email webhooks", () => {
  it("verify a Standard Webhooks signature and refuse a stale one", async () => {
    const s = await setup();
    const body = JSON.stringify({ type: "message", id: "sms-1", from: "9876543210", text: "STOP", at: new Date(NOW * 1000).toISOString() });
    expect(await s.call("sms", body, s.local.signStandard(body, NOW))).toMatchObject({ status: 200, stored: 1 });
    expect(await s.call("sms", body, s.local.signStandard(body, NOW - 400))).toEqual({ status: 401 });
    expect(await s.call("sms", body, {})).toEqual({ status: 401 });
    expect(s.api.stored[0]).toMatchObject({ provider: "sms", event_id: "sms-1", kind: "message" });
  });
  it("accept an email delivery report", async () => {
    const s = await setup();
    const body = JSON.stringify({ type: "status", id: "ev-1", message_id: "mail-1", status: "failed", error: "bounced" });
    expect(await s.call("email", body, s.local.signStandard(body, NOW))).toMatchObject({ status: 200, stored: 1 });
    expect(s.api.stored[0]).toMatchObject({ provider: "email", kind: "status" });
  });
  it("do not take an inbound email as a message: email replies are not read", async () => {
    const s = await setup();
    const body = JSON.stringify({ type: "message", id: "ev-2", from: "a@b.c", text: "hi" });
    expect(await s.call("email", body, s.local.signStandard(body, NOW))).toEqual({ status: 400 });
  });
});
