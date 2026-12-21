import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch } from "../../../../../../lib/test-support";
import { openValue } from "../../../../../../lib/signed";
import { POST } from "./route";

const post = (fields: Record<string, string>, headers: Record<string, string> = { origin: "https://app.test" }) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return new NextRequest("https://app.test/api/v1/auth/otp/request", { method: "POST", body: form, headers: { "x-forwarded-for": "203.0.113.9", ...headers } });
};
const allowed = { allowed: true, ticket_id: "t1" };

beforeEach(() => { for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /api/v1/auth/otp/request", () => {
  it("caps URL-encoded forms by actual size even with a short declared length", async () => {
    const body = new URLSearchParams({ extra: "x".repeat(256 * 1024) });
    const req = new NextRequest("https://app.test/api/v1/auth/otp/request", { method: "POST", body, headers: { origin: "https://app.test", "content-length": "1" } });
    expect((await POST(req)).status).toBe(413);
  });

  it("refuses a request with no Turnstile token before it asks anyone anything", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ channel: "sms", identifier: "9876543210" }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://app.test/sign-in?error=captcha_required");
    expect(f.calls).toEqual([]);
  });

  it("sends nothing when Turnstile rejects the token", async () => {
    const f = fakeFetch({ "turnstile.test": { json: { success: false } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ channel: "sms", identifier: "9876543210", "cf-turnstile-response": "bad" }));
    expect(res.headers.get("location")).toBe("https://app.test/sign-in?error=captcha_failed");
    expect(f.calls.map((c) => new URL(c.url).host)).toEqual(["turnstile.test"]);
  });

  it("checks Turnstile, then the limits with hashed keys, then asks Supabase Auth for the code", async () => {
    const f = fakeFetch({ "turnstile.test": { json: { success: true } }, "svc_otp_gate": { json: allowed }, "/auth/v1/otp": { json: {} } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ channel: "sms", identifier: "98765 43210", "cf-turnstile-response": "ok" }));
    expect(res.headers.get("location")).toBe("https://app.test/sign-in/verify");
    expect(res.headers.get("set-cookie")).toContain("na_otp=");
    expect(f.calls.map((c) => new URL(c.url).pathname)).toEqual(["/verify", "/rest/v1/rpc/svc_otp_gate", "/auth/v1/otp"]);
    expect(f.calls[0]?.body).toContain("remoteip=203.0.113.9");
    expect(f.calls[1]?.headers.authorization).toBe("Bearer service-key");
    expect(f.calls[1]?.body).not.toContain("9876543210");
    expect(JSON.parse(f.calls[2]?.body ?? "{}")).toEqual({ phone: "+919876543210", create_user: true });
  });

  it("refuses past the limit and never asks Supabase Auth to send", async () => {
    const f = fakeFetch({ "turnstile.test": { json: { success: true } }, "svc_otp_gate": { json: { allowed: false, reason: "identifier_limit", retry_after_seconds: 1800 } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ channel: "email", identifier: "Asha@Example.com", "cf-turnstile-response": "ok" }));
    expect(res.headers.get("location")).toBe("https://app.test/sign-in?error=rate_limited&wait=1800&by=email");
    expect(f.calls.some((c) => c.url.includes("/auth/v1/otp"))).toBe(false);
  });

  it("fails closed when the counters cannot be read", async () => {
    const f = fakeFetch({ "turnstile.test": { json: { success: true } }, "svc_otp_gate": { status: 500, json: { code: "XX000", message: "down" } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ channel: "sms", identifier: "9876543210", "cf-turnstile-response": "ok" }));
    expect(res.headers.get("location")).toBe("https://app.test/sign-in?error=unavailable");
    expect(f.calls.some((c) => c.url.includes("/auth/v1/otp"))).toBe(false);
  });

  it("answers in the page language: the language rides along on a refusal and on the way to the code page", async () => {
    vi.stubGlobal("fetch", fakeFetch({}).fetch);
    const refused = await POST(post({ channel: "sms", identifier: "123", lang: "hi", "cf-turnstile-response": "ok" }));
    expect(refused.headers.get("location")).toBe("https://app.test/sign-in?error=invalid_identifier&lang=hi");
    const f = fakeFetch({ "turnstile.test": { json: { success: true } }, "svc_otp_gate": { json: allowed }, "/auth/v1/otp": { json: {} } });
    vi.stubGlobal("fetch", f.fetch);
    const sent = await POST(post({ channel: "sms", identifier: "9876543210", lang: "hi", "cf-turnstile-response": "ok" }));
    expect(sent.headers.get("location")).toBe("https://app.test/sign-in/verify?lang=hi");
    const other = await POST(post({ channel: "sms", identifier: "9876543210", lang: "fr", "cf-turnstile-response": "" }));
    expect(other.headers.get("location")).toBe("https://app.test/sign-in?error=captcha_required");
  });

  it("hands back what was typed in a short sealed cookie when the form is refused, so the field is not emptied, and drops it once a code is on its way", async () => {
    const typed = (res: Response): { v: string; channel: string } | null => {
      const raw = (res.headers.getSetCookie().find((c) => c.startsWith("na_typed=")) ?? "").split(";")[0]?.slice("na_typed=".length) ?? "";
      return openValue(raw, ENV.SESSION_SECRET ?? "", "typed", Math.floor(Date.now() / 1000));
    };
    vi.stubGlobal("fetch", fakeFetch({}).fetch);
    const short = await POST(post({ channel: "sms", identifier: "987654321", "cf-turnstile-response": "ok" }));
    expect(short.headers.get("location")).toBe("https://app.test/sign-in?error=invalid_identifier");
    expect(typed(short)).toEqual({ v: "987654321", channel: "sms" });
    expect(short.headers.getSetCookie().find((c) => c.startsWith("na_typed="))).toMatch(/Path=\/sign-in/);
    expect(short.headers.get("location")).not.toContain("987654321");
    const mail = await POST(post({ channel: "email", identifier: "asha@", "cf-turnstile-response": "ok" }));
    expect(typed(mail)).toEqual({ v: "asha@", channel: "email" });
    const long = await POST(post({ channel: "sms", identifier: "9".repeat(500), "cf-turnstile-response": "ok" }));
    expect(typed(long)?.v).toHaveLength(80);
    const f = fakeFetch({ "turnstile.test": { json: { success: true } }, "svc_otp_gate": { json: allowed }, "/auth/v1/otp": { json: {} } });
    vi.stubGlobal("fetch", f.fetch);
    const sent = await POST(post({ channel: "sms", identifier: "9876543210", "cf-turnstile-response": "ok" }));
    expect(sent.headers.getSetCookie().find((c) => c.startsWith("na_typed="))).toMatch(/Max-Age=0/);
  });

  it("strips spaces, +91 and a leading 0 down to the ten digits before anything is asked", async () => {
    for (const typed of ["+91 98765 43210", "098765 43210", "9876543210", "91-98765-43210"]) {
      const f = fakeFetch({ "turnstile.test": { json: { success: true } }, "svc_otp_gate": { json: allowed }, "/auth/v1/otp": { json: {} } });
      vi.stubGlobal("fetch", f.fetch);
      await POST(post({ channel: "sms", identifier: typed, "cf-turnstile-response": "ok" }));
      expect(JSON.parse(f.calls[2]?.body ?? "{}"), typed).toMatchObject({ phone: "+919876543210" });
    }
  });

  it("refuses a post from another site and answers 503 when sign-in is not configured", async () => {
    vi.stubGlobal("fetch", fakeFetch({}).fetch);
    expect((await POST(post({ identifier: "9876543210" }, { origin: "https://evil.test" }))).status).toBe(403);
    vi.stubEnv("OTP_HASH_SECRET", "");
    expect((await POST(post({ identifier: "9876543210" }))).status).toBe(503);
  });
});
