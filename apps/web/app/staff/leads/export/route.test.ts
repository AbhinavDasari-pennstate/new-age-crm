import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch, staffCookie } from "../../../../lib/test-support";
import { POST } from "./route";

const post = (headers: Record<string, string> = { origin: "https://app.test", cookie: staffCookie() }) => new NextRequest("https://app.test/staff/leads/export", { method: "POST", body: new FormData(), headers });

beforeEach(() => { for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const row = { enquiry_ref: "NA-26-000001", first_name: "=cmd|' /C calc'!A0", last_name: "Rao", phone_masked: "98xxxxxx10", email_masked: "a***@example.com", stage: "new", state: "Kerala", city: "Kochi", source: "walk-in", owner_name: "Meera", created_at: "2026-12-19T05:00:00Z" };

describe("POST /staff/leads/export", () => {
  it("gives the masked rows as a file a spreadsheet cannot run", async () => {
    const f = fakeFetch({ export_leads_masked: { json: { granted: true, code: "ok", rows: [row] } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="leads-\d{4}-\d{2}-\d{2}\.csv"$/);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const text = await res.text();
    expect(text).toContain("98xxxxxx10");
    expect(text).toContain("'=cmd");
    expect(text).not.toContain(",=cmd");
  });

  it("goes back to the list with a reason when the database does not grant the export", async () => {
    vi.stubGlobal("fetch", fakeFetch({ export_leads_masked: { json: { granted: false, code: "mfa_required" } } }).fetch);
    expect((await POST(post())).headers.get("location")).toBe("https://app.test/staff/leads?error=mfa_required");
    vi.stubGlobal("fetch", fakeFetch({ export_leads_masked: { json: { granted: false, code: "not_permitted" } } }).fetch);
    expect((await POST(post())).headers.get("location")).toBe("https://app.test/staff/leads?error=not_permitted");
    vi.stubGlobal("fetch", fakeFetch({ export_leads_masked: { status: 403, json: { code: "42501", message: "x" } } }).fetch);
    expect((await POST(post())).headers.get("location")).toBe("https://app.test/staff/leads?error=not_permitted");
  });

  it("refuses another site, no session, an applicant and a session that is not college sign-in", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(post({ origin: "https://evil.test", cookie: staffCookie() }))).status).toBe(403);
    expect((await POST(post({ origin: "https://app.test" }))).headers.get("location")).toBe("https://app.test/staff/sign-in");
    expect((await POST(post({ origin: "https://app.test", cookie: staffCookie("google", "applicant") }))).headers.get("location")).toBe("https://app.test/staff/sign-in");
    expect((await POST(post({ origin: "https://app.test", cookie: staffCookie("email") }))).headers.get("location")).toBe("https://app.test/staff/sign-in?error=sso_required");
    expect(f.calls).toEqual([]);
  });
});
