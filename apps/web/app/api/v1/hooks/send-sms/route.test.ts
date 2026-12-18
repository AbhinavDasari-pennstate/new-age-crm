import { signWebhook } from "@newage/core/auth";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch } from "../../../../../lib/test-support";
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
});
