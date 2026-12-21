import { hashIdentifier, signWebhook } from "@newage/core/auth";
import { messagingRuntime } from "@newage/core/messaging";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cryptoEnv, ENV, fakeFetch } from "../../../../../lib/test-support";
import { POST } from "./route";

const body = JSON.stringify({ user: { phone: "919876543210" }, sms: { otp: "123456", phone: "919876543210" } });
const signed = (raw = body, ts = Math.floor(Date.now() / 1000)) =>
  new Request("https://app.test/api/v1/hooks/send-sms", { method: "POST", body: raw, headers: { "webhook-id": "msg_1", "webhook-timestamp": String(ts), "webhook-signature": signWebhook(ENV.SEND_SMS_HOOK_SECRET ?? "", "msg_1", ts, raw) } });

beforeEach(() => { for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /api/v1/hooks/send-sms", () => {
  it("sends the code through the DLT gateway for a signed request that passed the gate", async () => {
    const f = fakeFetch({ svc_otp_consume: { json: true }, "sms.test": { json: { id: "m1" } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(signed());
    expect(res.status).toBe(200);
    expect(JSON.parse(f.calls[1]?.body ?? "{}")).toEqual({ to: "+919876543210", senderId: "NWAGEC", templateId: "1107000000000000001", text: "123456 is your New Age code." });
    expect(f.calls[1]?.headers.authorization).toBe("Bearer gw-key");
  });

  it("refuses a request that Supabase Auth did not sign, and touches nothing", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    const forged = new Request("https://app.test/api/v1/hooks/send-sms", { method: "POST", body, headers: { "webhook-id": "x", "webhook-timestamp": String(Math.floor(Date.now() / 1000)), "webhook-signature": "v1,AAAA" } });
    expect((await POST(forged)).status).toBe(401);
    expect(f.calls).toEqual([]);
  });

  it("refuses an oversized request before reading it whole, and touches nothing", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(new Request("https://app.test/api/v1/hooks/send-sms", { method: "POST", body: "x".repeat(64 * 1024 + 1) }));
    expect(res.status).toBe(413);
    expect(f.calls).toEqual([]);
  });

  it("sends nothing for a request that never passed the gate", async () => {
    const f = fakeFetch({ svc_otp_consume: { json: false } });
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(signed())).status).toBe(429);
    expect(f.calls.some((c) => c.url.includes("sms.test"))).toBe(false);
  });

  it("does not send when the DLT template id is not configured", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    vi.stubEnv("DLT_TEMPLATE_ID", "");
    expect((await POST(signed())).status).toBe(503);
    expect(f.calls).toEqual([]);
  });

  it("reports a counter outage as a failure, not as a sent code", async () => {
    const f = fakeFetch({ svc_otp_consume: { status: 500, json: { code: "XX000", message: "down" } } });
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(signed())).status).toBe(502);
  });

  // R1-M10: the sign-in code on WhatsApp when the SMS operator refuses it, only where a messaging provider is set up and the college has the template.
  describe("the WhatsApp fallback", () => {
    const otpTemplate = { id: "t1", code: "otp_wa", name: "Code", channel: "whatsapp", language: "en", category: "authentication", subject: null, body: "{{1}} is your code", variable_count: 1, dlt_template_id: null, dlt_header: null, dlt_category: null, wa_template_name: "otp_wa", wa_approval_status: "approved", system_use: "otp_fallback" };
    const refused = { svc_otp_consume: { json: true }, "sms.test": { status: 500, json: { message: "no" } } };
    const set = async () => {
      for (const [k, v] of Object.entries({ ...(await cryptoEnv()), MESSAGING_PROVIDER: "local", MESSAGING_WEBHOOK_SECRET: randomBytes(24).toString("hex") })) vi.stubEnv(k, v);
    };

    it("sends the code as the approved template and answers 200", async () => {
      await set();
      const f = fakeFetch({ ...refused, svc_system_template: { json: otpTemplate }, svc_otp_mark_whatsapp: { json: true } });
      vi.stubGlobal("fetch", f.fetch);
      expect((await POST(signed())).status).toBe(200);
      // The sign-in screen is told where the code went: noted on the request, by the number's keyed hash, never the number.
      const marked = f.calls.filter((c) => c.url.includes("svc_otp_mark_whatsapp"));
      expect(marked.map((c) => JSON.parse(c.body))).toEqual([{ p_identifier_hash: hashIdentifier(ENV.OTP_HASH_SECRET ?? "", "+919876543210") }]);
      const rt = await messagingRuntime(process.env as Record<string, string | undefined>);
      expect(rt?.local.sent).toEqual([expect.objectContaining({ channel: "whatsapp", to: "+919876543210", templateName: "otp_wa", variables: ["123456"] })]);
    });

    it("answers 502 as before when the college has no such template, and notes nothing", async () => {
      await set();
      const f = fakeFetch({ ...refused, svc_system_template: { json: null } });
      vi.stubGlobal("fetch", f.fetch);
      expect((await POST(signed())).status).toBe(502);
      expect(f.calls.some((c) => c.url.includes("svc_otp_mark_whatsapp"))).toBe(false);
    });

    it("still answers 200 when noting the channel fails, because the code went out", async () => {
      await set();
      vi.stubGlobal("fetch", fakeFetch({ ...refused, svc_system_template: { json: otpTemplate }, svc_otp_mark_whatsapp: { status: 500, json: { code: "XX000", message: "down" } } }).fetch);
      expect((await POST(signed())).status).toBe(200);
    });

    it("answers 502 as before when no messaging provider is set up, and never asks the database for a template", async () => {
      const f = fakeFetch(refused);
      vi.stubGlobal("fetch", f.fetch);
      expect((await POST(signed())).status).toBe(502);
      expect(f.calls.some((c) => c.url.includes("svc_system_template"))).toBe(false);
    });
  });
});
