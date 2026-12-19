import { describe, expect, it } from "vitest";
import { GoTrue, GoTrueError } from "./gotrue";

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };
function stub(handler: (c: Call) => { status?: number; json?: unknown }) {
  const calls: Call[] = [];
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      url: String(url), method: init?.method ?? "GET",
      headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v])),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    const r = handler(call);
    return new Response(JSON.stringify(r.json ?? {}), { status: r.status ?? 200 });
  }) as typeof fetch;
  return { calls, gotrue: new GoTrue({ baseUrl: "https://x.supabase.test/", anonKey: "anon", fetch: fetchFn }) };
}

describe("GoTrue client", () => {
  it("asks for an SMS or email code, creating the account when new", async () => {
    const { calls, gotrue } = stub(() => ({}));
    await gotrue.sendOtp({ channel: "sms", identifier: "+919876543210" });
    await gotrue.sendOtp({ channel: "email", identifier: "a@b.in" });
    expect(calls.map((c) => [c.url, c.body])).toEqual([
      ["https://x.supabase.test/auth/v1/otp", { phone: "+919876543210", create_user: true }],
      ["https://x.supabase.test/auth/v1/otp", { email: "a@b.in", create_user: true }],
    ]);
    expect(calls[0]?.headers.apikey).toBe("anon");
  });

  it("verifies a code and returns the session", async () => {
    const { calls, gotrue } = stub(() => ({ json: { access_token: "AT", refresh_token: "RT", expires_in: 3600, user: { id: "u9" } } }));
    expect(await gotrue.verifyOtp({ channel: "sms", identifier: "+919876543210", code: "123456" })).toEqual({
      ok: true, session: { accessToken: "AT", refreshToken: "RT", expiresIn: 3600, userId: "u9" },
    });
    expect(calls[0]?.body).toEqual({ type: "sms", phone: "+919876543210", token: "123456" });
    await gotrue.verifyOtp({ channel: "email", identifier: "a@b.in", code: "123456" });
    expect(calls[1]?.body).toEqual({ type: "email", email: "a@b.in", token: "123456" });
  });

  it("reports a refused code as invalid and a server error as an error", async () => {
    expect(await stub(() => ({ status: 403, json: { msg: "Token has expired or is invalid" } })).gotrue.verifyOtp({ channel: "sms", identifier: "+91x", code: "1" })).toEqual({ ok: false, reason: "invalid" });
    await expect(stub(() => ({ status: 500 })).gotrue.verifyOtp({ channel: "sms", identifier: "+91x", code: "1" })).rejects.toBeInstanceOf(GoTrueError);
    await expect(stub(() => ({ json: {} })).gotrue.verifyOtp({ channel: "sms", identifier: "+91x", code: "1" })).rejects.toBeInstanceOf(GoTrueError);
  });

  it("builds the SSO start address with PKCE and the provider", () => {
    const { gotrue } = stub(() => ({}));
    const url = new URL(gotrue.authorizeUrl({ provider: "azure", redirectTo: "https://app.test/auth/callback", codeChallenge: "CH" }));
    expect(url.origin + url.pathname).toBe("https://x.supabase.test/auth/v1/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      provider: "azure", redirect_to: "https://app.test/auth/callback", code_challenge: "CH", code_challenge_method: "s256", scopes: "email",
    });
  });

  it("exchanges the PKCE code and refreshes", async () => {
    const { calls, gotrue } = stub(() => ({ json: { access_token: "AT", refresh_token: "RT", expires_in: 3600, user: { id: "u1" } } }));
    expect(await gotrue.exchangeCode({ authCode: "C", codeVerifier: "V" })).toMatchObject({ accessToken: "AT", userId: "u1" });
    expect(calls[0]?.url).toBe("https://x.supabase.test/auth/v1/token?grant_type=pkce");
    expect(calls[0]?.body).toEqual({ auth_code: "C", code_verifier: "V" });
    await gotrue.refresh("RT0");
    expect(calls[1]?.url).toBe("https://x.supabase.test/auth/v1/token?grant_type=refresh_token");
    expect(calls[1]?.body).toEqual({ refresh_token: "RT0" });
  });

  it("lists, enrols, challenges and verifies TOTP factors with the user's token", async () => {
    const { calls, gotrue } = stub((c) => {
      if (c.url.endsWith("/user")) return { json: { id: "u1", factors: [{ id: "f1", factor_type: "totp", status: "verified" }, { id: "f2", factor_type: "phone", status: "verified" }] } };
      if (c.url.endsWith("/factors")) return { json: { id: "f3", totp: { qr_code: "<svg/>", secret: "SEC", uri: "otpauth://x" } } };
      if (c.url.endsWith("/challenge")) return { json: { id: "ch1" } };
      return { json: { access_token: "AT2", refresh_token: "RT2", expires_in: 3600, user: { id: "u1" } } };
    });
    expect(await gotrue.listFactors("AT")).toEqual([{ id: "f1", type: "totp", status: "verified" }, { id: "f2", type: "phone", status: "verified" }]);
    expect(await gotrue.enrolTotp("AT", "Phone")).toEqual({ factorId: "f3", qrSvg: "<svg/>", secret: "SEC", uri: "otpauth://x" });
    expect(await gotrue.challenge("AT", "f1")).toBe("ch1");
    expect(await gotrue.verifyFactor("AT", "f1", "ch1", "654321")).toMatchObject({ ok: true, session: { accessToken: "AT2" } });
    expect(calls.every((c) => c.headers.authorization === "Bearer AT")).toBe(true);
    expect(calls.map((c) => c.url.replace("https://x.supabase.test/auth/v1", ""))).toEqual(["/user", "/factors", "/factors/f1/challenge", "/factors/f1/verify"]);
    expect(calls[3]?.body).toEqual({ challenge_id: "ch1", code: "654321" });
  });

  it("removes an unfinished authenticator, so a retry does not pile them up", async () => {
    const { calls, gotrue } = stub(() => ({ json: {} }));
    await gotrue.unenrol("AT", "f9");
    expect(calls[0]).toMatchObject({ url: "https://x.supabase.test/auth/v1/factors/f9", method: "DELETE" });
    expect(calls[0]?.headers.authorization).toBe("Bearer AT");
  });

  it("reports a wrong authenticator code as invalid", async () => {
    expect(await stub(() => ({ status: 400, json: { code: "mfa_verification_failed" } })).gotrue.verifyFactor("AT", "f", "c", "1")).toEqual({ ok: false, reason: "invalid" });
  });

  it("signs out, and does not throw when signing out fails", async () => {
    const { calls, gotrue } = stub(() => ({ status: 500 }));
    await expect(gotrue.logout("AT")).resolves.toBeUndefined();
    expect(calls[0]?.url).toBe("https://x.supabase.test/auth/v1/logout");
  });

  it("signs out this session only when asked for the local scope, so the person stays signed in on their other devices", async () => {
    const { calls, gotrue } = stub(() => ({ status: 204 }));
    await gotrue.logout("AT", "local");
    expect(calls[0]?.url).toBe("https://x.supabase.test/auth/v1/logout?scope=local");
  });
});
