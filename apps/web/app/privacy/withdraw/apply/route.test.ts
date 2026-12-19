import { withdrawToken } from "@newage/core/privacy";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch } from "../../../../lib/test-support";
import { POST } from "./route";

const REF = "NA-26-000123";
const secret = () => ENV.SESSION_SECRET ?? "";
const post = (fields: Record<string, string>, headers: Record<string, string> = { origin: "https://app.test" }) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return new NextRequest("https://app.test/privacy/withdraw/apply", { method: "POST", body: form, headers });
};
const good = (purpose = "marketing_whatsapp" as const) => ({ ref: REF, purpose, t: withdrawToken(secret(), REF, purpose) });
const location = (r: Response) => r.headers.get("location");

beforeEach(() => { for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /privacy/withdraw/apply", () => {
  it("withdraws the marketing consent the link names, as the server, and shows the answer on the same address", async () => {
    const f = fakeFetch({ svc_withdraw_by_link: { json: { status: "withdrawn" } } });
    vi.stubGlobal("fetch", f.fetch);
    const g = good();
    const res = await POST(post({ ...g, lang: "hi" }));
    expect(location(res)).toBe(`https://app.test/privacy/withdraw?ref=${REF}&purpose=marketing_whatsapp&t=${g.t}&lang=hi&status=withdrawn`);
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]?.headers.authorization).toBe("Bearer service-key");
    expect(JSON.parse(f.calls[0]?.body ?? "{}")).toEqual({ p_enquiry_ref: REF, p_purpose: "marketing_whatsapp" });
  });

  it("says the same for a consent never given and for a reference that is not ours, so the page cannot be used to find profiles", async () => {
    for (const status of ["not_given", "unknown"]) {
      vi.stubGlobal("fetch", fakeFetch({ svc_withdraw_by_link: { json: { status } } }).fetch);
      expect(location(await POST(post(good())))).toContain("status=not_given");
    }
  });

  it("shows a failure of the database without the details", async () => {
    vi.stubGlobal("fetch", fakeFetch({ svc_withdraw_by_link: { status: 500, json: { code: "XX000", message: "secret detail" } } }).fetch);
    const res = await POST(post(good()));
    expect(location(res)).toContain("status=failed");
    expect(location(res)).not.toContain("secret");
  });

  it("refuses a link that was changed, a purpose that is not marketing, and a post from another site, and reports each as access_denied", async () => {
    const f = fakeFetch({ log_access_denied: { json: null } });
    vi.stubGlobal("fetch", f.fetch);
    const g = good();
    const other = withdrawToken(secret(), "NA-26-000124", "marketing_whatsapp");
    for (const bad of [{ ...g, ref: "NA-26-000124" }, { ...g, purpose: "marketing_email" }, { ...g, t: other }, { ...g, purpose: "counselling_contact" }, { ref: REF, purpose: g.purpose }]) {
      expect((await POST(post(bad))).status).toBe(403);
    }
    expect((await POST(post(g, { origin: "https://evil.test" }))).status).toBe(403);
    expect(f.calls.some((c) => c.url.includes("svc_withdraw_by_link"))).toBe(false);
    expect(f.calls.filter((c) => c.url.includes("log_access_denied")).length).toBeGreaterThan(0);
  });
});
