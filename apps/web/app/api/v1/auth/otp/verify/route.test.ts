import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch } from "../../../../../../lib/test-support";
import { sealValue } from "../../../../../../lib/signed";
import { POST } from "./route";

const cookie = (secs = 600) => `na_otp=${sealValue({ channel: "sms", identifier: "+919876543210" }, ENV.SESSION_SECRET ?? "", "otp", Math.floor(Date.now() / 1000) + secs)}`;
const post = (fields: Record<string, string>, headers: Record<string, string> = {}) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return new NextRequest("https://app.test/api/v1/auth/otp/verify", { method: "POST", body: form, headers: { origin: "https://app.test", ...headers } });
};
const jwt = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
const session = { access_token: jwt({ exp: 9999999999, aal: "aal1" }), refresh_token: "r1", expires_in: 3600, user: { id: "u1" } };

beforeEach(() => { for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /api/v1/auth/otp/verify", () => {
  it("signs the person in with a signed, http-only, same-site cookie after a right code", async () => {
    const f = fakeFetch({ svc_otp_verify_status: { json: { locked: false } }, "/auth/v1/verify": { json: session }, svc_otp_record_verify: { json: { locked: false } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ code: "123 456", lang: "hi" }, { cookie: cookie() }));
    expect(res.headers.get("location")).toBe("https://app.test/account");
    const set = res.headers.getSetCookie().find((c) => c.startsWith("na_session=")) ?? "";
    expect(set).toMatch(/HttpOnly/i);
    expect(set).toMatch(/SameSite=lax/i);
    expect(set).toMatch(/Secure/i);
    expect(JSON.parse(f.calls[1]?.body ?? "{}")).toEqual({ type: "sms", phone: "+919876543210", token: "123456" });
    const sealed = /na_session=([^;]+)/.exec(set)?.[1] ?? "";
    expect(JSON.parse(Buffer.from(sealed.split(".")[0] ?? "", "base64url").toString())).toMatchObject({ kind: "applicant", sub: "u1", refreshToken: "r1", lang: "hi" });
  });

  it("goes back to the reminder link it came from, once, and only to an application id", async () => {
    const ID = "0f6f3b9a-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
    const resume = (v: unknown, secs = 600, purpose = "resume") => `na_resume=${sealValue(v, ENV.SESSION_SECRET ?? "", purpose, Math.floor(Date.now() / 1000) + secs)}`;
    const go = async (kept: string) => {
      vi.stubGlobal("fetch", fakeFetch({ svc_otp_verify_status: { json: { locked: false } }, "/auth/v1/verify": { json: session }, svc_otp_record_verify: { json: { locked: false } } }).fetch);
      return POST(post({ code: "123456" }, { cookie: `${cookie()}; ${kept}` }));
    };
    const res = await go(resume(ID));
    expect(res.headers.get("location")).toBe(`https://app.test/account/resume/${ID}`);
    expect(res.headers.getSetCookie().find((c) => c.startsWith("na_resume="))).toContain("Max-Age=0");
    for (const kept of [resume("//evil.test"), resume(`${ID}/../../x`), resume(ID, -5), resume(ID, 600, "otp"), "na_resume=junk"]) {
      expect((await go(kept)).headers.get("location")).toBe("https://app.test/account");
    }
  });

  it("answers a wrong code with the same sentence and counts it, no cookie", async () => {
    const f = fakeFetch({ svc_otp_verify_status: { json: { locked: false } }, "/auth/v1/verify": { status: 403, json: {} }, svc_otp_record_verify: (c) => ({ json: { locked: false, _p: JSON.parse(c.body) } }) });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ code: "000000" }, { cookie: cookie() }));
    expect(res.headers.get("location")).toBe("https://app.test/sign-in/verify?error=invalid");
    expect(res.headers.getSetCookie().some((c) => c.startsWith("na_session="))).toBe(false);
    expect(JSON.parse(f.calls[2]?.body ?? "{}")).toMatchObject({ p_success: false });
  });

  it("does not even try the code once the number is locked", async () => {
    const f = fakeFetch({ svc_otp_verify_status: { json: { locked: true, retry_after_seconds: 1500 } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ code: "123456", lang: "hi" }, { cookie: cookie() }));
    expect(res.headers.get("location")).toBe("https://app.test/sign-in/verify?error=locked&wait=1500&lang=hi");
    expect(f.calls.length).toBe(1);
  });

  it("sends a person with no code request, an expired one or a changed one back to the start", async () => {
    vi.stubGlobal("fetch", fakeFetch({}).fetch);
    for (const c of [undefined, cookie(-5), `${cookie()}x`]) {
      const res = await POST(post({ code: "123456" }, c ? { cookie: c } : {}));
      expect(res.headers.get("location")).toBe("https://app.test/sign-in");
    }
  });

  it("refuses a post from another site", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(post({ code: "123456" }, { cookie: cookie(), origin: "https://evil.test" }))).status).toBe(403);
    expect(f.calls).toEqual([]);
  });

  it("rejects a code that is not digits without asking anyone", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ code: "12ab56" }, { cookie: cookie() }));
    expect(res.headers.get("location")).toBe("https://app.test/sign-in/verify?error=invalid");
    expect(f.calls).toEqual([]);
  });
});
