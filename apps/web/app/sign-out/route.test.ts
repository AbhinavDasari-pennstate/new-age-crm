import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sealSession } from "@newage/core/auth";
import { ENV, fakeFetch } from "../../lib/test-support";
import { POST } from "./route";

const now = () => Math.floor(Date.now() / 1000);
const cookie = (kind: "staff" | "applicant", lastActive: number, lang?: "hi") => `na_session=${sealSession({ kind, sub: "u1", accessToken: "AT", refreshToken: "RT", accessExp: now() + 3000, issuedAt: now() - 60, lastActive, ...(lang ? { lang } : {}) }, ENV.SESSION_SECRET ?? "")}`;
const post = (headers: Record<string, string>) => new NextRequest("https://app.test/sign-out", { method: "POST", headers: { origin: "https://app.test", ...headers } });

beforeEach(() => { for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /sign-out", () => {
  it("preserves the offline page and install preference when the worker has cleared storage", async () => {
    const res = await POST(post({ "x-storage-cleared": "1" }));
    expect(res.headers.get("clear-site-data")).toBe('"cache"');
  });

  it("ends the Supabase session, clears the cookie and the browser's cache, and goes to the right sign-in", async () => {
    const f = fakeFetch({ "/auth/v1/logout": { json: {} } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ cookie: cookie("staff", now() - 5) }));
    expect(res.headers.get("location")).toBe("https://app.test/staff/sign-in?error=signed_out");
    expect(res.headers.getSetCookie().find((c) => c.startsWith("na_session=")) ?? "").toMatch(/Max-Age=0/);
    expect(res.headers.get("clear-site-data")).toBe('"cache", "storage"');
    expect(f.calls[0]?.headers.authorization).toBe("Bearer AT");
    expect((await POST(post({ cookie: cookie("applicant", now() - 5) }))).headers.get("location")).toBe("https://app.test/sign-in?error=signed_out");
    expect((await POST(post({ cookie: cookie("applicant", now() - 5, "hi") }))).headers.get("location")).toBe("https://app.test/sign-in?error=signed_out&lang=hi");
  });
  it("still signs out a session that had run out, and one that was never there", async () => {
    const f = fakeFetch({ "/auth/v1/logout": { status: 401, json: {} } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ cookie: cookie("staff", now() - 99999) }));
    expect(f.calls[0]?.headers.authorization).toBe("Bearer AT");
    expect(res.headers.getSetCookie().find((c) => c.startsWith("na_session=")) ?? "").toMatch(/Max-Age=0/);
    expect((await POST(post({}))).headers.get("location")).toBe("https://app.test/sign-in?error=signed_out");
  });
  it("refuses a post from another site", async () => {
    expect((await POST(post({ origin: "https://evil.test" }))).status).toBe(403);
  });
});
