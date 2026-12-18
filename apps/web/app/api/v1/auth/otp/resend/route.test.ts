import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch } from "../../../../../../lib/test-support";
import { openValue, sealValue } from "../../../../../../lib/signed";
import { POST } from "./route";

const now = () => Math.floor(Date.now() / 1000);
const cookie = (channel = "sms", identifier = "+919876543210") => `na_otp=${sealValue({ channel, identifier }, ENV.SESSION_SECRET ?? "", "otp", now() + 120)}`;
const post = (fields: Record<string, string>, headers: Record<string, string> = { origin: "https://app.test", cookie: cookie() }) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return new NextRequest("https://app.test/api/v1/auth/otp/resend", { method: "POST", body: form, headers: { "x-forwarded-for": "203.0.113.9", ...headers } });
};
const allowed = { allowed: true, ticket_id: "t1" };

beforeEach(() => { for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /api/v1/auth/otp/resend", () => {
  it("sends a new code to the number the first one went to, through the same bot check and limits", async () => {
    const f = fakeFetch({ "turnstile.test": { json: { success: true } }, "svc_otp_gate": { json: allowed }, "/auth/v1/otp": { json: {} } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ "cf-turnstile-response": "ok" }));
    expect(res.headers.get("location")).toBe("https://app.test/sign-in/verify?resend=sent");
    expect(f.calls.map((c) => new URL(c.url).pathname)).toEqual(["/verify", "/rest/v1/rpc/svc_otp_gate", "/auth/v1/otp"]);
    expect(JSON.parse(f.calls[1]?.body ?? "{}")).toMatchObject({ p_channel: "sms" });
    expect(f.calls[1]?.body).not.toContain("9876543210");
    expect(JSON.parse(f.calls[2]?.body ?? "{}")).toEqual({ phone: "+919876543210", create_user: true });
    const fresh = (res.headers.getSetCookie().find((c) => c.startsWith("na_otp=")) ?? "").split(";")[0]?.slice("na_otp=".length);
    expect(openValue(fresh, ENV.SESSION_SECRET ?? "", "otp", now() + 500)).toEqual({ channel: "sms", identifier: "+919876543210" });
  });

  it("uses the email address when the first code went by email, and keeps the page language", async () => {
    const f = fakeFetch({ "turnstile.test": { json: { success: true } }, "svc_otp_gate": { json: allowed }, "/auth/v1/otp": { json: {} } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ lang: "hi", "cf-turnstile-response": "ok" }, { origin: "https://app.test", cookie: cookie("email", "asha@example.com") }));
    expect(res.headers.get("location")).toBe("https://app.test/sign-in/verify?resend=sent&lang=hi");
    expect(JSON.parse(f.calls[2]?.body ?? "{}")).toEqual({ email: "asha@example.com", create_user: true });
  });

  it("says how long to wait when the limits refuse, and asks Supabase Auth for nothing", async () => {
    const f = fakeFetch({ "turnstile.test": { json: { success: true } }, "svc_otp_gate": { json: { allowed: false, reason: "cooldown", retry_after_seconds: 30 } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ "cf-turnstile-response": "ok" }));
    expect(res.headers.get("location")).toBe("https://app.test/sign-in/verify?resend=rate_limited&wait=30");
    expect(f.calls.some((c) => c.url.includes("/auth/v1/otp"))).toBe(false);
  });

  it("asks for the bot check again, and sends nothing without it", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(post({}))).headers.get("location")).toBe("https://app.test/sign-in/verify?resend=captcha_required");
    expect(f.calls).toEqual([]);
    vi.stubGlobal("fetch", fakeFetch({ "turnstile.test": { json: { success: false } } }).fetch);
    expect((await POST(post({ "cf-turnstile-response": "bad" }))).headers.get("location")).toBe("https://app.test/sign-in/verify?resend=captcha_failed");
  });

  it("fails closed when the counters cannot be read", async () => {
    const f = fakeFetch({ "turnstile.test": { json: { success: true } }, "svc_otp_gate": { status: 500, json: { code: "XX000", message: "down" } } });
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(post({ "cf-turnstile-response": "ok" }))).headers.get("location")).toBe("https://app.test/sign-in/verify?resend=unavailable");
    expect(f.calls.some((c) => c.url.includes("/auth/v1/otp"))).toBe(false);
  });

  it("goes back to the first step when there is no pending sign-in, and refuses another site", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(post({ "cf-turnstile-response": "ok" }, { origin: "https://app.test" }))).headers.get("location")).toBe("https://app.test/sign-in");
    expect((await POST(post({ lang: "hi" }, { origin: "https://app.test", cookie: "na_otp=junk" }))).headers.get("location")).toBe("https://app.test/sign-in?lang=hi");
    expect((await POST(post({ "cf-turnstile-response": "ok" }, { origin: "https://evil.test", cookie: cookie() }))).status).toBe(403);
    expect(f.calls).toEqual([]);
    vi.stubEnv("OTP_HASH_SECRET", "");
    expect((await POST(post({ "cf-turnstile-response": "ok" }))).status).toBe(503);
  });
});
