import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENQUIRY_COOKIE } from "../../../../../lib/enquiry-draft";
import { openValue } from "../../../../../lib/signed";
import { ENQUIRY_ENV, fakeFetch } from "../../../../../lib/test-support";
import { POST } from "./route";

const NOTICE = "11111111-1111-4111-8111-000000000001";
const PROGRAMME = "33333333-3333-4333-8333-000000000001";
const form = (over: Record<string, string | string[]> = {}): Record<string, string | string[]> => ({
  first_name: "Asha", last_name: "Rao", state: "Telangana", programme: PROGRAMME, dob: "2000-05-05", identifier: "98765 43210",
  purpose: ["counselling_contact"], notice_id: NOTICE, source: "web_enquiry", lang: "en", "cf-turnstile-response": "ok", ...over,
});
const post = (fields: Record<string, string | string[]>, headers: Record<string, string> = { origin: "https://app.test" }) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const one of Array.isArray(v) ? v : [v]) f.append(k, one);
  return new NextRequest("https://app.test/api/v1/enquiry/start", { method: "POST", body: f, headers: { "x-forwarded-for": "203.0.113.9", ...headers } });
};
const ok = { "turnstile.test": { json: { success: true } }, svc_otp_gate: { json: { allowed: true, ticket_id: "t1" } }, "/auth/v1/otp": { json: {} } };
const kept = (res: Response) => {
  const raw = res.headers.getSetCookie().find((c) => c.startsWith(`${ENQUIRY_COOKIE}=`)) ?? "";
  return { raw, value: openValue<Record<string, unknown>>(/=([^;]*)/.exec(raw)?.[1], ENQUIRY_ENV.SESSION_SECRET ?? "", "enquiry", Math.floor(Date.now() / 1000)) };
};

beforeEach(() => { for (const [k, v] of Object.entries(ENQUIRY_ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /api/v1/enquiry/start", () => {
  it("rejects oversized multipart data before checking the captcha", async () => {
    const f = fakeFetch(ok);
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(post(form({ extra: "x".repeat(256 * 1024) })))).status).toBe(413);
    expect(f.calls).toEqual([]);
  });

  it("checks the bot test, then the limits, then sends the code, and writes nothing", async () => {
    const f = fakeFetch(ok);
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post(form()));
    expect(res.headers.get("location")).toBe("https://app.test/enquire/verify");
    expect(f.calls.map((c) => new URL(c.url).pathname)).toEqual(["/verify", "/rest/v1/rpc/svc_otp_gate", "/auth/v1/otp"]);
    expect(JSON.parse(f.calls[2]?.body ?? "{}")).toEqual({ phone: "+919876543210", create_user: true });
    expect(f.calls.some((c) => c.url.includes("svc_adult_enquiry"))).toBe(false);
  });

  it("keeps the draft in a sealed, http-only cookie that shows nothing the person typed", async () => {
    vi.stubGlobal("fetch", fakeFetch(ok).fetch);
    const { raw, value } = kept(await POST(post(form({ purpose: ["counselling_contact", "marketing_email"] }))));
    expect(raw).toMatch(/HttpOnly/i);
    expect(raw).toMatch(/SameSite=lax/i);
    expect(raw).not.toMatch(/9876543210|Asha|Rao|Telangana|2000/);
    expect(value).toMatchObject({ firstName: "Asha", lastName: "Rao", contact: "+919876543210", channel: "sms", dob: "2000-05-05", programmeId: PROGRAMME, purposes: ["counselling_contact", "marketing_email"], noticeId: NOTICE, source: "web_enquiry" });
  });

  it("takes an email address in the same box and sends the code to it", async () => {
    const f = fakeFetch(ok);
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post(form({ identifier: " Asha.Rao@Example.com " })));
    expect(res.headers.get("location")).toBe("https://app.test/enquire/verify");
    expect(JSON.parse(f.calls[2]?.body ?? "{}")).toEqual({ email: "asha.rao@example.com", create_user: true });
    expect(kept(res).value).toMatchObject({ channel: "email", contact: "asha.rao@example.com" });
  });

  it("answers every number the same way, whether or not it already has an account (nothing is looked up)", async () => {
    const answers: string[] = [];
    for (const identifier of ["98765 43210", "91234 56789"]) {
      const f = fakeFetch(ok);
      vi.stubGlobal("fetch", f.fetch);
      const res = await POST(post(form({ identifier })));
      answers.push(`${res.status} ${res.headers.get("location")}`);
      expect(f.calls.map((c) => new URL(c.url).pathname)).toEqual(["/verify", "/rest/v1/rpc/svc_otp_gate", "/auth/v1/otp"]);
    }
    expect(answers[0]).toBe(answers[1]);
  });

  it("sends a person under 18 back without asking anyone anything and without keeping the date", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post(form({ dob: "2012-01-01" })));
    expect(res.headers.get("location")).toBe("https://app.test/enquire?error=not_adult");
    expect(f.calls).toEqual([]);
    expect(kept(res).raw).toBe("");
  });

  it("never keeps a date that is not an adult's, even when something else on the form is wrong too", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post(form({ dob: "2012-01-01", first_name: "", identifier: "" })));
    expect(res.headers.get("location")).toBe("https://app.test/enquire?error=not_adult");
    expect(kept(res).raw).toBe("");
  });

  it("sends a blank date back the same way", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post(form({ dob: "" })));
    expect(res.headers.get("location")).toBe("https://app.test/enquire?error=not_adult");
    expect(f.calls).toEqual([]);
  });

  it("refuses without the counselling consent, keeping what was typed", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post(form({ purpose: ["marketing_email"] })));
    expect(res.headers.get("location")).toBe("https://app.test/enquire?error=counselling_required");
    expect(f.calls).toEqual([]);
    expect(kept(res).value).toMatchObject({ firstName: "Asha", purposes: ["marketing_email"] });
  });

  it("drops a purpose it does not offer and a state it does not know", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post(form({ purpose: ["counselling_contact", "sharing_with_partner"], state: "Narnia" })));
    expect(res.headers.get("location")).toBe("https://app.test/enquire?error=invalid_state");
    expect(kept(res).value).toMatchObject({ purposes: ["counselling_contact"], state: "" });
  });

  it("reports a contact that is neither a number nor an address", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post(form({ identifier: "12345", lang: "hi" })));
    expect(res.headers.get("location")).toBe("https://app.test/enquire?error=invalid_contact&lang=hi");
    expect(f.calls).toEqual([]);
  });

  it("goes back with the bot-test error and keeps the form", async () => {
    const f = fakeFetch({ "turnstile.test": { json: { success: false } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post(form()));
    expect(res.headers.get("location")).toBe("https://app.test/enquire?error=captcha_failed");
    expect(kept(res).value).toMatchObject({ firstName: "Asha" });
  });

  it("passes the wait on when the limits say so", async () => {
    const f = fakeFetch({ "turnstile.test": { json: { success: true } }, svc_otp_gate: { json: { allowed: false, reason: "identifier_limit", retry_after_seconds: 1800 } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post(form()));
    expect(res.headers.get("location")).toBe("https://app.test/enquire?error=rate_limited&wait=1800");
  });

  it("refuses a post from another site and asks nobody", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(post(form(), { origin: "https://evil.test" }))).status).toBe(403);
    expect(f.calls).toEqual([]);
  });

  it("says it is not set up when the Data Protection Officer's contact is missing", async () => {
    vi.stubEnv("DPO_NAME", "");
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(post(form()))).status).toBe(503);
    expect(f.calls).toEqual([]);
  });

  it("says it is not set up when the environment is not named, instead of assuming a developer's", async () => {
    vi.stubEnv("APP_ENV", "");
    expect((await POST(post(form()))).status).toBe(503);
  });
});
