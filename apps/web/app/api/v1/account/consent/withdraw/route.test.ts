import { sealSession } from "@newage/core/auth";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch } from "../../../../../../lib/test-support";
import { POST } from "./route";

const LEAD = "00000000-0000-4000-8000-000000000001";
const now = () => Math.floor(Date.now() / 1000);
const cookie = (kind = "applicant") => `na_session=${sealSession({ kind: kind as "applicant", sub: "u1", accessToken: "AT", refreshToken: "RT", accessExp: now() + 3000, issuedAt: now() - 60, lastActive: now() - 10 }, ENV.SESSION_SECRET ?? "")}`;
const post = (fields: Record<string, string>, headers: Record<string, string> = { origin: "https://app.test", cookie: cookie() }) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return new NextRequest("https://app.test/api/v1/account/consent/withdraw", { method: "POST", body: form, headers });
};

beforeEach(() => { for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /api/v1/account/consent/withdraw", () => {
  it("asks the database to withdraw, as the signed-in person, and says so", async () => {
    const f = fakeFetch({ withdraw_consent: { json: { status: "withdrawn", purpose: "marketing_email" } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ lead_id: LEAD, purpose: "marketing_email", lang: "hi" }));
    expect(res.headers.get("location")).toBe("https://app.test/account?withdraw=done&lang=hi");
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]?.url).toBe("https://sb.test/rest/v1/rpc/withdraw_consent");
    expect(f.calls[0]?.headers.authorization).toBe("Bearer AT");
    expect(JSON.parse(f.calls[0]?.body ?? "{}")).toEqual({ p_lead_id: LEAD, p_purpose: "marketing_email" });
  });
  it("comes back to the Privacy and Consent page when that is where the tap was", async () => {
    vi.stubGlobal("fetch", fakeFetch({ withdraw_consent: { json: { status: "withdrawn", purpose: "marketing_whatsapp" } } }).fetch);
    expect((await POST(post({ lead_id: LEAD, purpose: "marketing_whatsapp", next: "privacy", lang: "hi" }))).headers.get("location")).toBe("https://app.test/account/privacy?withdraw=done&lang=hi");
    // Any other value of the field is ignored: the form cannot send a person anywhere else.
    vi.stubGlobal("fetch", fakeFetch({ withdraw_consent: { json: { status: "withdrawn" } } }).fetch);
    expect((await POST(post({ lead_id: LEAD, purpose: "marketing_whatsapp", next: "https://evil.test" }))).headers.get("location")).toBe("https://app.test/account?withdraw=done");
  });
  it("reports a consent that was not active and a profile that is not theirs, each in its own words", async () => {
    for (const [status, code] of [["not_given", "not_given"], ["denied", "denied"]] as const) {
      vi.stubGlobal("fetch", fakeFetch({ withdraw_consent: { json: { status } } }).fetch);
      expect((await POST(post({ lead_id: LEAD, purpose: "marketing_sms" }))).headers.get("location")).toBe(`https://app.test/account?withdraw=${code}`);
    }
  });
  it("reports a failure of the database without the details", async () => {
    vi.stubGlobal("fetch", fakeFetch({ withdraw_consent: { status: 500, json: { code: "XX000", message: "secret detail" } } }).fetch);
    const res = await POST(post({ lead_id: LEAD, purpose: "marketing_sms" }));
    expect(res.headers.get("location")).toBe("https://app.test/account?withdraw=failed");
  });
  it("sends a person with no applicant session to sign in, asking nobody", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(post({ lead_id: LEAD, purpose: "marketing_sms" }, { origin: "https://app.test" }))).headers.get("location")).toBe("https://app.test/sign-in");
    expect((await POST(post({ lead_id: LEAD, purpose: "marketing_sms" }, { origin: "https://app.test", cookie: cookie("staff") }))).headers.get("location")).toBe("https://app.test/sign-in");
    expect(f.calls).toEqual([]);
  });
  it("does not pass on an id or a purpose that is not the right shape", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    for (const bad of [{ lead_id: "1; drop table", purpose: "marketing_sms" }, { lead_id: LEAD, purpose: "x'; --" }, { lead_id: LEAD, purpose: "" }]) {
      expect((await POST(post(bad))).headers.get("location")).toBe("https://app.test/account?withdraw=failed");
    }
    expect(f.calls).toEqual([]);
  });
  it("answers a post from another site with 403 and reports the refusal as an access_denied event", async () => {
    const f = fakeFetch({ log_access_denied: { json: null } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ lead_id: LEAD, purpose: "marketing_sms" }, { origin: "https://evil.test", cookie: cookie() }));
    expect(res.status).toBe(403);
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]?.url).toBe("https://sb.test/rest/v1/rpc/log_access_denied");
    expect(JSON.parse(f.calls[0]?.body ?? "{}")).toEqual({ p_route: "/api/v1/account/consent/withdraw", p_status: 403, p_method: "POST" });
  });
});
