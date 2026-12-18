import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV } from "../../../lib/test-support";
import { GET } from "./route";

beforeEach(() => { for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v); });
afterEach(() => vi.unstubAllEnvs());

describe("GET /auth/sso", () => {
  it("starts a PKCE sign-in whose challenge matches the verifier kept in the cookie", () => {
    const res = GET(new NextRequest("https://app.test/auth/sso?provider=google"));
    const to = new URL(res.headers.get("location") ?? "");
    expect(`${to.origin}${to.pathname}`).toBe("https://sb.test/auth/v1/authorize");
    expect(to.searchParams.get("provider")).toBe("google");
    expect(to.searchParams.get("redirect_to")).toBe("https://app.test/auth/callback");
    expect(to.searchParams.get("code_challenge_method")).toBe("s256");
    const set = res.headers.getSetCookie().find((c) => c.startsWith("na_pkce=")) ?? "";
    const verifier = /na_pkce=([^;]+)/.exec(set)?.[1] ?? "";
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(createHash("sha256").update(verifier).digest("base64url")).toBe(to.searchParams.get("code_challenge"));
    expect(set).toMatch(/HttpOnly/i);
    expect(set).toMatch(/Path=\/auth/);
  });
  it("remembers a Hindi choice for the way back, and only a language it knows", () => {
    const lang = (url: string) => (GET(new NextRequest(url)).headers.getSetCookie().find((c) => c.startsWith("na_lang=")) ?? "").split(";")[0];
    expect(lang("https://app.test/auth/sso?provider=google&lang=hi")).toBe("na_lang=hi");
    expect(lang("https://app.test/auth/sso?provider=google")).toBe("na_lang=en");
    expect(lang("https://app.test/auth/sso?provider=google&lang=%3Cb%3E")).toBe("na_lang=en");
    expect(GET(new NextRequest("https://app.test/auth/sso?provider=google&lang=hi")).headers.getSetCookie().find((c) => c.startsWith("na_lang="))).toMatch(/Path=\/auth/);
    expect(GET(new NextRequest("https://app.test/auth/sso?provider=github&lang=hi")).headers.get("location")).toBe("https://app.test/staff/sign-in?error=sso_failed&lang=hi");
  });
  it("uses a fresh verifier every time and refuses a provider that is not Google or Microsoft", () => {
    const a = GET(new NextRequest("https://app.test/auth/sso?provider=azure")).headers.getSetCookie()[0];
    const b = GET(new NextRequest("https://app.test/auth/sso?provider=azure")).headers.getSetCookie()[0];
    expect(a).not.toBe(b);
    const bad = GET(new NextRequest("https://app.test/auth/sso?provider=github"));
    expect(bad.headers.get("location")).toBe("https://app.test/staff/sign-in?error=sso_failed");
    expect(bad.headers.getSetCookie()).toEqual([]);
  });
});
