import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENQUIRY_COOKIE } from "../../../../../lib/enquiry-draft";
import { sealValue } from "../../../../../lib/signed";
import { ENQUIRY_ENV, fakeFetch } from "../../../../../lib/test-support";
import { POST } from "./route";

const draft = { firstName: "Asha", lastName: "", state: "Telangana", programmeId: null, dob: "2000-05-05", channel: "email", contact: "asha@example.com", purposes: ["counselling_contact"], noticeId: "n", source: "web_enquiry" };
const cookie = `${ENQUIRY_COOKIE}=${sealValue(draft, ENQUIRY_ENV.SESSION_SECRET ?? "", "enquiry", Math.floor(Date.now() / 1000) + 900)}`;
const post = (fields: Record<string, string>, headers: Record<string, string> = { cookie, origin: "https://app.test" }) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return new NextRequest("https://app.test/api/v1/enquiry/resend", { method: "POST", body: f, headers });
};

beforeEach(() => { for (const [k, v] of Object.entries(ENQUIRY_ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /api/v1/enquiry/resend", () => {
  it("sends a new code to the contact in the draft, through the same bot check and limits", async () => {
    const f = fakeFetch({ "turnstile.test": { json: { success: true } }, svc_otp_gate: { json: { allowed: true, ticket_id: "t" } }, "/auth/v1/otp": { json: {} } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ "cf-turnstile-response": "ok" }));
    expect(res.headers.get("location")).toBe("https://app.test/enquire/verify?resend=sent");
    expect(JSON.parse(f.calls[2]?.body ?? "{}")).toEqual({ email: "asha@example.com", create_user: true });
  });
  it("sends nothing without the bot check", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({}));
    expect(res.headers.get("location")).toBe("https://app.test/enquire/verify?resend=captcha_required");
    expect(f.calls).toEqual([]);
  });
  it("sends a person with no draft back to the form and refuses another site", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(post({}, { origin: "https://app.test" }))).headers.get("location")).toBe("https://app.test/enquire");
    expect((await POST(post({}, { cookie, origin: "https://evil.test" }))).status).toBe(403);
    expect(f.calls).toEqual([]);
  });
});
