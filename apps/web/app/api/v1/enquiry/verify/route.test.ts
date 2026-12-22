import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENQUIRY_COOKIE } from "../../../../../lib/enquiry-draft";
import { sealValue } from "../../../../../lib/signed";
import { ENQUIRY_ENV, fakeFetch, tokenResponse } from "../../../../../lib/test-support";
import { POST } from "./route";

const draft = { firstName: "Asha", lastName: "Rao", state: "Telangana", programmeId: "33333333-3333-4333-8333-000000000001", dob: "2000-05-05", channel: "sms", contact: "+919876543210", purposes: ["counselling_contact", "marketing_email"], noticeId: "11111111-1111-4111-8111-000000000001", source: "web_enquiry" };
const cookie = (d: unknown = draft, secs = 900) => `${ENQUIRY_COOKIE}=${sealValue(d, ENQUIRY_ENV.SESSION_SECRET ?? "", "enquiry", Math.floor(Date.now() / 1000) + secs)}`;
const post = (fields: Record<string, string>, headers: Record<string, string> = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return new NextRequest("https://app.test/api/v1/enquiry/verify", { method: "POST", body: f, headers: { origin: "https://app.test", ...headers } });
};
const goodCode = { svc_otp_verify_status: { json: { locked: false } }, "/auth/v1/verify": { json: tokenResponse({ exp: 9999999999, aal: "aal1" }, "user-1") }, svc_otp_record_verify: { json: { locked: false } } };
const created = { status: "created", enquiry_ref: "NA-27-000123", lead_id: "00000000-0000-4000-8000-000000000001" };
const cookieNamed = (res: Response, name: string) => res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));

beforeEach(() => { for (const [k, v] of Object.entries(ENQUIRY_ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /api/v1/enquiry/verify", () => {
  it("writes the enquiry after a right code, starts the applicant session and clears the draft", async () => {
    const f = fakeFetch({ ...goodCode, svc_adult_enquiry: { json: created } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ code: "123 456", lang: "hi" }, { cookie: cookie() }));
    expect(res.headers.get("location")).toBe("https://app.test/account?done=1");
    const session = cookieNamed(res, "na_session") ?? "";
    expect(session).toMatch(/HttpOnly/i);
    expect(session).toMatch(/SameSite=lax/i);
    expect(cookieNamed(res, ENQUIRY_COOKIE)).toMatch(/Max-Age=0/i);
    const write = f.calls.find((c) => c.url.includes("svc_adult_enquiry"));
    expect(write?.headers.authorization).toBe("Bearer service-key");
    expect(JSON.parse(write?.body ?? "{}")).toMatchObject({
      p_user_id: "user-1", p_first_name: "Asha", p_last_name: "Rao", p_state: "Telangana", p_dob_declared: "2000-05-05", p_source: "web_enquiry",
      p_notice_id: draft.noticeId, p_purposes: ["counselling_contact", "marketing_email"], p_programme_ids: [draft.programmeId], p_email_bidx: null, p_email_enc: null,
    });
  });

  it("gives the database the contact only as a blind index, a mask and ciphertext", async () => {
    const f = fakeFetch({ ...goodCode, svc_adult_enquiry: { json: created } });
    vi.stubGlobal("fetch", f.fetch);
    await POST(post({ code: "123456" }, { cookie: cookie() }));
    const write = f.calls.find((c) => c.url.includes("svc_adult_enquiry"));
    const row = JSON.parse(write?.body ?? "{}") as Record<string, string>;
    // the fake identity provider names its user after the number; a real one issues a uuid
    expect(JSON.stringify({ ...row, p_user_id: "uuid" })).not.toMatch(/9876543210|98765 43210/);
    expect(row.p_phone_masked).toMatch(/^98x+10$|^98/);
    expect(row.p_phone_bidx).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(row.p_phone_enc).toMatch(/^\\x[0-9a-f]+$/);
  });

  it("gives a contact that is taken the generic screen: no session, no name, and the session it opened is ended", async () => {
    const f = fakeFetch({ ...goodCode, svc_adult_enquiry: { json: { status: "taken" } }, "/auth/v1/logout": { status: 204, json: {} } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ code: "123456" }, { cookie: cookie() }));
    expect(res.headers.get("location")).toBe("https://app.test/enquire/taken");
    expect(cookieNamed(res, "na_session")).toBeUndefined();
    expect(cookieNamed(res, ENQUIRY_COOKIE)).toMatch(/Max-Age=0/i);
    expect(f.calls.some((c) => c.url.endsWith("/auth/v1/logout?scope=local"))).toBe(true);
    expect(await res.text()).not.toMatch(/Asha|Rao/);
  });

  it("sends a wrong code back and writes nothing", async () => {
    const f = fakeFetch({ svc_otp_verify_status: { json: { locked: false } }, "/auth/v1/verify": { status: 403, json: {} }, svc_otp_record_verify: { json: { locked: false } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ code: "000000" }, { cookie: cookie() }));
    expect(res.headers.get("location")).toBe("https://app.test/enquire/verify?error=invalid");
    expect(cookieNamed(res, "na_session")).toBeUndefined();
    expect(f.calls.some((c) => c.url.includes("svc_adult_enquiry"))).toBe(false);
  });

  it("does not try the code once the contact is locked", async () => {
    const f = fakeFetch({ svc_otp_verify_status: { json: { locked: true, retry_after_seconds: 1500 } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ code: "123456", lang: "hi" }, { cookie: cookie() }));
    expect(res.headers.get("location")).toBe("https://app.test/enquire/verify?error=locked&wait=1500&lang=hi");
  });

  it("sends the person back to the form, keeping what was typed, when the notice changed or the programme closed", async () => {
    for (const [status, code] of [["notice_changed", "notice_changed"], ["programme_unavailable", "programme"]] as const) {
      const f = fakeFetch({ ...goodCode, svc_adult_enquiry: { json: { status } }, "/auth/v1/logout": { status: 204, json: {} } });
      vi.stubGlobal("fetch", f.fetch);
      const res = await POST(post({ code: "123456" }, { cookie: cookie() }));
      expect(res.headers.get("location")).toBe(`https://app.test/enquire?error=${code}`);
      expect(cookieNamed(res, "na_session")).toBeUndefined();
      expect(cookieNamed(res, ENQUIRY_COOKIE)).toBeUndefined();
    }
  });

  it("ends the session it opened and reports a failure when the database errors", async () => {
    const f = fakeFetch({ ...goodCode, svc_adult_enquiry: { status: 500, json: { code: "XX000", message: "boom" } }, "/auth/v1/logout": { status: 204, json: {} } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ code: "123456" }, { cookie: cookie() }));
    expect(res.headers.get("location")).toBe("https://app.test/enquire/verify?error=unavailable");
    expect(cookieNamed(res, "na_session")).toBeUndefined();
    expect(f.calls.some((c) => c.url.endsWith("/auth/v1/logout?scope=local"))).toBe(true);
  });

  it("sends a person with no draft, an expired one or a changed one back to the form", async () => {
    vi.stubGlobal("fetch", fakeFetch({}).fetch);
    for (const c of [undefined, cookie(draft, -5), `${cookie()}x`, cookie({ firstName: 5 })]) {
      const res = await POST(post({ code: "123456" }, c ? { cookie: c } : {}));
      expect(res.headers.get("location")).toBe("https://app.test/enquire");
    }
  });

  it("rejects a code that is not digits without asking anyone, and a post from another site", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(post({ code: "12ab56" }, { cookie: cookie() }))).headers.get("location")).toBe("https://app.test/enquire/verify?error=invalid");
    expect((await POST(post({ code: "123456" }, { cookie: cookie(), origin: "https://evil.test" }))).status).toBe(403);
    expect(f.calls).toEqual([]);
  });

  it("will not store a contact when it has no keys for this environment (production without its AWS settings)", async () => {
    vi.stubEnv("APP_ENV", "production");
    vi.stubEnv("AWS_REGION", "");
    vi.stubEnv("COLLEGE_SLUG", "demo");
    vi.stubEnv("BLIND_INDEX_KEY_WRAPPED", Buffer.alloc(60, 1).toString("base64"));
    const f = fakeFetch({ ...goodCode, svc_adult_enquiry: { json: created }, "/auth/v1/logout": { status: 204, json: {} } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ code: "123456" }, { cookie: cookie() }));
    expect(res.headers.get("location")).toBe("https://app.test/enquire/verify?error=unavailable");
    expect(f.calls.some((c) => c.url.includes("svc_adult_enquiry"))).toBe(false);
  });
});
