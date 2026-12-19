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
  return new NextRequest("https://app.test/account/privacy/request", { method: "POST", body: form, headers });
};
const location = (r: Response) => r.headers.get("location");

beforeEach(async () => { for (const [k, v] of Object.entries({ ...ENV, ...(await cryptoEnv()) })) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /account/privacy/request", () => {
  it("raises the request as the signed-in person, with the words sealed before they leave the server", async () => {
    const f = fakeFetch({ create_privacy_request: { json: { created: true, request_id: "r1" } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ lead_id: LEAD, kind: "correction", text: "My city is wrong", lang: "hi" })))).toBe("https://app.test/account/privacy?done=sent&lang=hi");
    expect(f.calls[0]?.headers.authorization).toBe("Bearer AT");
    const body = JSON.parse(f.calls[0]?.body ?? "{}");
    expect(body).toMatchObject({ p_lead_id: LEAD, p_kind: "correction" });
    expect(body.p_details_enc).toMatch(/^\\x[0-9a-f]+$/);
    expect(JSON.stringify(body)).not.toContain("city is wrong");
  });

  it("shows the database's refusal as a code, and a request with no words as no ciphertext", async () => {
    vi.stubGlobal("fetch", fakeFetch({ create_privacy_request: { json: { created: false, code: "already_open" } } }).fetch);
    expect(location(await POST(post({ lead_id: LEAD, kind: "erasure" })))).toBe("https://app.test/account/privacy?error=already_open");
    const f = fakeFetch({ create_privacy_request: { json: { created: true, request_id: "r2" } } });
    vi.stubGlobal("fetch", f.fetch);
    await POST(post({ lead_id: LEAD, kind: "grievance", text: "" }));
    expect(JSON.parse(f.calls[0]?.body ?? "{}").p_details_enc).toBeNull();
  });

  it("refuses a kind the page does not offer, a long text, another site and a session that is not an applicant's", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ lead_id: LEAD, kind: "access" })))).toBe("https://app.test/account/privacy?error=bad_input");
    expect(location(await POST(post({ lead_id: LEAD, kind: "erasure", text: "x".repeat(4001) })))).toBe("https://app.test/account/privacy?error=too_long");
    expect(location(await POST(post({ lead_id: "nope", kind: "erasure" })))).toBe("https://app.test/account/privacy?error=bad_input");
    expect(location(await POST(post({ lead_id: LEAD, kind: "erasure" }, { origin: "https://app.test", cookie: cookie("staff") })))).toBe("https://app.test/sign-in");
    expect(location(await POST(post({ lead_id: LEAD, kind: "erasure" }, { origin: "https://app.test" })))).toBe("https://app.test/sign-in");
    expect(f.calls).toEqual([]);
  });

  it("answers a post from another site with 403 and reports it as an access_denied event", async () => {
    const f = fakeFetch({ log_access_denied: { json: null } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ lead_id: LEAD, kind: "erasure" }, { origin: "https://evil.test", cookie: cookie() }));
    expect(res.status).toBe(403);
    expect(f.calls.some((c) => c.url.includes("log_access_denied"))).toBe(true);
    expect(f.calls.some((c) => c.url.includes("create_privacy_request"))).toBe(false);
  });
});
