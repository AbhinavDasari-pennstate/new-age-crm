import { sealSession } from "@newage/core/auth";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch } from "../../../../../../lib/test-support";
import { POST } from "./route";

const LEAD = "0f6f3b9a-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
const now = () => Math.floor(Date.now() / 1000);
const cookie = () => `na_session=${sealSession({ kind: "applicant", sub: "u1", accessToken: "AT", refreshToken: "RT", accessExp: now() + 3000, issuedAt: now(), lastActive: now() }, ENV.SESSION_SECRET ?? "")}`;
const post = (fields: Record<string, string>, headers: Record<string, string> = { cookie: cookie() }) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return new NextRequest("https://app.test/api/v1/account/parent-link/remove", { method: "POST", body: form, headers: { origin: "https://app.test", ...headers } });
};

beforeEach(() => { for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /api/v1/account/parent-link/remove", () => {
  it.each([
    [{ removed: true, code: "ok" }, "https://app.test/account?done=parent_removed&lang=hi"],
    [{ removed: false, code: "none" }, "https://app.test/account?done=parent_none&lang=hi"],
    [{ removed: false, code: "no_access" }, "https://app.test/account?error=parent_denied&lang=hi"],
  ])("asks the database for that profile and says what it answered: %o", async (answer, address) => {
    const f = fakeFetch({ remove_parent_link: { json: answer } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ lead_id: LEAD, lang: "hi" }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(address);
    expect(JSON.parse(f.calls[0]?.body ?? "{}")).toEqual({ p_lead_id: LEAD });
  });

  it("asks nothing for a crafted id, a signed-out person or a post from another site", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(post({ lead_id: "x" }))).headers.get("location")).toBe("https://app.test/account?error=parent_failed");
    expect((await POST(post({ lead_id: LEAD }, {}))).headers.get("location")).toBe("https://app.test/sign-in");
    expect((await POST(post({ lead_id: LEAD }, { cookie: cookie(), origin: "https://evil.test" }))).status).toBe(403);
    expect(f.calls.filter((c) => c.url.includes("remove_parent_link"))).toEqual([]);
  });
});
