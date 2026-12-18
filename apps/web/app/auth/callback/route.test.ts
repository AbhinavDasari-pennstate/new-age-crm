import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch, tokenResponse } from "../../../lib/test-support";
import { GET } from "./route";

const req = (qs: string, cookie?: string) => new NextRequest(`https://app.test/auth/callback${qs}`, { headers: cookie ? { cookie } : {} });
const sessionCookie = (res: Response) => res.headers.getSetCookie().find((c) => c.startsWith("na_session=")) ?? "";

beforeEach(() => { for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("GET /auth/callback", () => {
  it("claims access before it sets a cookie, then sends a staff member with no authenticator to set one up", async () => {
    const f = fakeFetch({ "grant_type=pkce": { json: tokenResponse() }, claim_staff_access: { json: { roles: ["ADM"] } }, "/auth/v1/user": { json: { factors: [] } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await GET(req("?code=abc", "na_pkce=verifier123"));
    expect(res.headers.get("location")).toBe("https://app.test/staff/mfa");
    expect(JSON.parse(f.calls[0]?.body ?? "{}")).toEqual({ auth_code: "abc", code_verifier: "verifier123" });
    expect(f.calls.map((c) => new URL(c.url).pathname)).toEqual(["/auth/v1/token", "/rest/v1/rpc/claim_staff_access", "/auth/v1/user"]);
    expect(sessionCookie(res)).toMatch(/HttpOnly/i);
  });

  it("carries the language chosen before sign-in into the session, and into a refusal", async () => {
    const f = fakeFetch({ "grant_type=pkce": { json: tokenResponse() }, claim_staff_access: { json: { roles: ["ADM"] } }, "/auth/v1/user": { json: { factors: [] } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await GET(req("?code=abc", "na_pkce=v; na_lang=hi"));
    const sealed = sessionCookie(res).split(";")[0]?.slice("na_session=".length) ?? "";
    expect((JSON.parse(Buffer.from(sealed.split(".")[0] ?? "", "base64url").toString()) as { lang?: string }).lang).toBe("hi");
    const g = fakeFetch({ "grant_type=pkce": { json: tokenResponse() }, claim_staff_access: { status: 403, json: { code: "42501", message: "no_invitation" } }, "/auth/v1/logout": { json: {} } });
    vi.stubGlobal("fetch", g.fetch);
    expect((await GET(req("?code=abc", "na_pkce=v; na_lang=hi"))).headers.get("location")).toBe("https://app.test/staff/sign-in?error=no_invitation&lang=hi");
    expect((await GET(req("", "na_lang=hi"))).headers.get("location")).toBe("https://app.test/staff/sign-in?error=sso_failed&lang=hi");
    expect((await GET(req("?code=abc", "na_pkce=v; na_lang=<b>"))).headers.get("location")).toBe("https://app.test/staff/sign-in?error=no_invitation");
  });

  it("goes straight to the staff home when the session already carries the second factor", async () => {
    const f = fakeFetch({ "grant_type=pkce": { json: tokenResponse({ aal: "aal2", exp: 9999999999 }) }, claim_staff_access: { json: {} }, "/auth/v1/user": { json: { factors: [] } } });
    vi.stubGlobal("fetch", f.fetch);
    expect((await GET(req("?code=abc", "na_pkce=v"))).headers.get("location")).toBe("https://app.test/staff");
  });

  it("sets no cookie and ends the session when the database refuses the account", async () => {
    const f = fakeFetch({ "grant_type=pkce": { json: tokenResponse() }, claim_staff_access: { status: 403, json: { code: "42501", message: "no_invitation" } }, "/auth/v1/logout": { json: {} } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await GET(req("?code=abc", "na_pkce=v"));
    expect(res.headers.get("location")).toBe("https://app.test/staff/sign-in?error=no_invitation");
    expect(sessionCookie(res)).toBe("");
    expect(f.calls.some((c) => c.url.includes("/auth/v1/logout"))).toBe(true);
  });

  it("shows only codes it knows, never text from the database", async () => {
    const f = fakeFetch({ "grant_type=pkce": { json: tokenResponse() }, claim_staff_access: { status: 500, json: { code: "XX000", message: "<script>boom" } }, "/auth/v1/logout": { json: {} } });
    vi.stubGlobal("fetch", f.fetch);
    expect((await GET(req("?code=abc", "na_pkce=v"))).headers.get("location")).toBe("https://app.test/staff/sign-in?error=sso_failed");
  });

  it("does not exchange anything without a code or without the verifier cookie it set at the start", async () => {
    const f = fakeFetch({ "grant_type=pkce": { json: tokenResponse() } });
    vi.stubGlobal("fetch", f.fetch);
    for (const r of [req("?code=abc"), req("", "na_pkce=v")]) {
      const res = await GET(r);
      expect(res.headers.get("location")).toBe("https://app.test/staff/sign-in?error=sso_failed");
      expect(sessionCookie(res)).toBe("");
    }
    expect(f.calls).toEqual([]);
  });

  it("sets no session when the code is not accepted", async () => {
    vi.stubGlobal("fetch", fakeFetch({ "grant_type=pkce": { status: 400, json: {} } }).fetch);
    const res = await GET(req("?code=abc", "na_pkce=v"));
    expect(res.headers.get("location")).toBe("https://app.test/staff/sign-in?error=sso_failed");
    expect(sessionCookie(res)).toBe("");
  });
});
