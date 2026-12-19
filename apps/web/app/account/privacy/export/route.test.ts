import { sealSession } from "@newage/core/auth";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cryptoEnv, ENV, fakeFetch } from "../../../../lib/test-support";
import { POST } from "./route";

const LEAD = "00000000-0000-4000-8000-000000000001";
const now = () => Math.floor(Date.now() / 1000);
const cookie = (kind = "applicant") => `na_session=${sealSession({ kind: kind as "applicant", sub: "u1", accessToken: "AT", refreshToken: "RT", accessExp: now() + 3000, issuedAt: now() - 60, lastActive: now() - 10 }, ENV.SESSION_SECRET ?? "")}`;
const post = (fields: Record<string, string>, headers: Record<string, string> = { origin: "https://app.test", cookie: cookie() }) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return new NextRequest("https://app.test/account/privacy/export", { method: "POST", body: form, headers });
};
const raw = { enquiry_ref: "NA-26-000123", profiles: [{ first_name: "Asha" }], consents: [{ purpose: "marketing_email" }], timeline: [], follow_ups: [], requests: [] };

beforeEach(async () => { for (const [k, v] of Object.entries({ ...ENV, ...(await cryptoEnv()) })) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /account/privacy/export", () => {
  it("gives the signed-in person a file of their own data, as a download that is never cached", async () => {
    const f = fakeFetch({ privacy_export: { json: { granted: true, code: "ok", data: raw } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ lead_id: LEAD }));
    expect(f.calls[0]?.headers.authorization).toBe("Bearer AT");
    expect(JSON.parse(f.calls[0]?.body ?? "{}")).toEqual({ p_lead_id: LEAD });
    expect(res.headers.get("content-disposition")).toContain("attachment");
    expect(res.headers.get("cache-control")).toBe("no-store, private");
    expect(JSON.parse(await res.text())).toMatchObject({ enquiry_ref: "NA-26-000123", consents: [{ purpose: "marketing_email" }] });
  });

  it("goes back to the page with a code when the profile is not theirs", async () => {
    vi.stubGlobal("fetch", fakeFetch({ privacy_export: { json: { granted: false, code: "no_access" } } }).fetch);
    const res = await POST(post({ lead_id: LEAD }));
    expect(res.headers.get("location")).toBe("https://app.test/account/privacy?error=no_access");
    expect(res.headers.get("content-disposition")).toBeNull();
  });

  it("asks nobody for an id of the wrong shape, another site or another kind of session", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(post({ lead_id: "x" }))).headers.get("location")).toBe("https://app.test/account/privacy?error=bad_input");
    expect((await POST(post({ lead_id: LEAD }, { origin: "https://app.test", cookie: cookie("staff") }))).headers.get("location")).toBe("https://app.test/sign-in");
    expect(f.calls).toEqual([]);
  });
});
