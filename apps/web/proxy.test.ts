import { sealSession, type SessionData } from "@newage/core/auth";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch, jwt, tokenResponse } from "./lib/test-support";
import { openValue } from "./lib/signed";
import { proxy } from "./proxy";

const now = () => Math.floor(Date.now() / 1000);
const SSO = jwt({ aal: "aal2", exp: 9999999999, app_metadata: { provider: "google" } });
const session = (over: Partial<SessionData> = {}): SessionData => ({ kind: "staff", sub: "u1", accessToken: over.kind === "applicant" ? "AT" : SSO, refreshToken: "RT", accessExp: now() + 3000, issuedAt: now() - 60, lastActive: now() - 10, ...over });
const req = (path: string, s?: SessionData | string) => new NextRequest(`https://app.test${path}`, { headers: s ? { cookie: `na_session=${typeof s === "string" ? s : sealSession(s, ENV.SESSION_SECRET ?? "")}` } : {} });
const cleared = (res: Response) => (res.headers.getSetCookie().find((c) => c.startsWith("na_session=")) ?? "").includes("Max-Age=0");

// The cookie is built with now() and read back against now(): on a clock that moves, a second boundary between the two fails the run. The date is
// held still for each test (only Date: timers and the awaits of the fake fetch run as they are) and given back after.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-20T09:00:00Z"));
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("the session guard", () => {
  it("lets a live session through and moves only the idle clock", async () => {
    vi.stubGlobal("fetch", fakeFetch({}).fetch);
    const res = await proxy(req("/staff", session()));
    expect(res.headers.get("location")).toBeNull();
    const set = res.headers.getSetCookie().find((c) => c.startsWith("na_session=")) ?? "";
    const data = JSON.parse(Buffer.from(set.slice("na_session=".length).split(".")[0] ?? "", "base64url").toString()) as SessionData;
    expect(data.issuedAt).toBe(now() - 60);
    expect(data.lastActive).toBeGreaterThanOrEqual(now() - 1);
  });

  it("signs out an idle session in the person's language and ends it at Supabase Auth", async () => {
    const f = fakeFetch({ "/auth/v1/logout": { json: {} } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await proxy(req("/account", session({ kind: "applicant", lastActive: now() - 31 * 60, lang: "hi" })));
    expect(res.headers.get("location")).toBe("https://app.test/sign-in?expired=idle&lang=hi");
    expect(cleared(res)).toBe(true);
    expect(f.calls[0]?.headers.authorization).toBe("Bearer AT");
  });

  it("signs out a session past its absolute limit even when the person was just active", async () => {
    vi.stubGlobal("fetch", fakeFetch({ "/auth/v1/logout": { json: {} } }).fetch);
    const res = await proxy(req("/staff/users", session({ issuedAt: now() - 13 * 3600, lastActive: now() - 2 })));
    expect(res.headers.get("location")).toBe("https://app.test/staff/sign-in?expired=absolute");
    expect(cleared(res)).toBe(true);
  });

  it("sends a forged cookie, no cookie, and the wrong kind of session to the right sign-in", async () => {
    vi.stubGlobal("fetch", fakeFetch({}).fetch);
    expect((await proxy(req("/staff"))).headers.get("location")).toBe("https://app.test/staff/sign-in");
    const forged = await proxy(req("/staff", "eyJraW5kIjoic3RhZmYifQ.AAAA"));
    expect(forged.headers.get("location")).toBe("https://app.test/staff/sign-in");
    expect(cleared(forged)).toBe(true);
    expect((await proxy(req("/staff", session({ kind: "applicant" })))).headers.get("location")).toBe("https://app.test/staff/sign-in");
    expect((await proxy(req("/account", session({ kind: "staff" })))).headers.get("location")).toBe("https://app.test/sign-in");
  });

  it("renews the Supabase tokens before they lapse, keeping the sign-in time and the language", async () => {
    const f = fakeFetch({ "grant_type=refresh_token": { json: tokenResponse({ aal: "aal2", exp: now() + 3600 }) } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await proxy(req("/account", session({ kind: "applicant", accessExp: now() + 30, lang: "hi" })));
    expect(JSON.parse(f.calls[0]?.body ?? "{}")).toEqual({ refresh_token: "RT" });
    const set = res.headers.getSetCookie().find((c) => c.startsWith("na_session=")) ?? "";
    const data = JSON.parse(Buffer.from(set.slice("na_session=".length).split(".")[0] ?? "", "base64url").toString()) as SessionData;
    expect(data).toMatchObject({ refreshToken: "r1", issuedAt: now() - 60, lang: "hi" });
  });

  it("keeps the language the person picks with ?lang in the session, and ignores any other value", async () => {
    vi.stubGlobal("fetch", fakeFetch({}).fetch);
    const lang = (res: Response): string | undefined => {
      const set = res.headers.getSetCookie().find((c) => c.startsWith("na_session=")) ?? "";
      return (JSON.parse(Buffer.from(set.slice("na_session=".length).split(".")[0] ?? "", "base64url").toString()) as SessionData).lang;
    };
    expect(lang(await proxy(req("/staff/users?lang=hi", session())))).toBe("hi");
    expect(lang(await proxy(req("/staff?lang=en", session({ lang: "hi" }))))).toBe("en");
    expect(lang(await proxy(req("/staff", session({ lang: "hi" }))))).toBe("hi");
    expect(lang(await proxy(req("/staff?lang=fr", session({ lang: "hi" }))))).toBe("hi");
    expect(lang(await proxy(req("/staff?lang=%3Cb%3E", session())))).toBeUndefined();
  });

  it("signs out a session whose tokens cannot be renewed", async () => {
    vi.stubGlobal("fetch", fakeFetch({ "grant_type=refresh_token": { status: 400, json: {} } }).fetch);
    const res = await proxy(req("/staff", session({ accessExp: now() + 5 })));
    expect(res.headers.get("location")).toBe("https://app.test/staff/sign-in?expired=refresh");
    expect(cleared(res)).toBe(true);
  });

  it("does not let a one-time-code sign-in open a staff page, even in a staff session (R1-M4 follow-up 15)", async () => {
    const f = fakeFetch({ "/auth/v1/logout": { json: {} } });
    vi.stubGlobal("fetch", f.fetch);
    for (const provider of ["email", "phone", undefined]) {
      const res = await proxy(req("/staff/leads", session({ accessToken: jwt({ aal: "aal2", exp: 9999999999, ...(provider ? { app_metadata: { provider } } : {}) }) })));
      expect(res.headers.get("location"), String(provider)).toBe("https://app.test/staff/sign-in?error=sso_required");
      expect(cleared(res)).toBe(true);
    }
    expect(f.calls.filter((c) => c.url.includes("/auth/v1/logout"))).toHaveLength(3);
    // The college accounts in use do pass.
    for (const provider of ["google", "azure"]) {
      const ok = await proxy(req("/staff/leads", session({ accessToken: jwt({ aal: "aal2", exp: 9999999999, app_metadata: { provider } }) })));
      expect(ok.headers.get("location"), provider).toBeNull();
    }
  });

  it("lets the staff sign-in page open without a session, and says so plainly when sign-in is not configured", async () => {
    expect((await proxy(req("/staff/sign-in"))).headers.get("location")).toBeNull();
    vi.stubEnv("SESSION_SECRET", "");
    const res = await proxy(req("/staff"));
    expect(res.status).toBe(503);
  });
});

// The reminder link (R2-M3): a person who is signed out goes to sign-in and comes back to it, by a sealed cookie that holds the application id and nothing else.
describe("the reminder link while signed out", () => {
  const ID = "0f6f3b9a-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
  const kept = (res: Response) => res.headers.getSetCookie().find((c) => c.startsWith("na_resume=")) ?? "";
  const held = (res: Response) => openValue<string>(kept(res).slice("na_resume=".length).split(";")[0], ENV.SESSION_SECRET ?? "", "resume", now());

  it("goes to sign-in in the language of the link and keeps the application id for an hour", async () => {
    vi.stubGlobal("fetch", fakeFetch({}).fetch);
    const res = await proxy(req(`/account/resume/${ID}?lang=hi`));
    expect(res.headers.get("location")).toBe("https://app.test/sign-in?lang=hi");
    expect(held(res)).toBe(ID);
    expect(kept(res)).toContain("Max-Age=3600");
    expect(kept(res)).toContain("Path=/");
    expect(kept(res)).toContain("HttpOnly");
  });

  it("keeps it when an old session has run out", async () => {
    vi.stubGlobal("fetch", fakeFetch({ "/auth/v1/logout": { json: {} } }).fetch);
    const res = await proxy(req(`/account/resume/${ID}`, session({ kind: "applicant", lastActive: now() - 31 * 60 })));
    expect(res.headers.get("location")).toBe("https://app.test/sign-in?expired=idle");
    expect(held(res)).toBe(ID);
  });

  it("keeps nothing for anything that is not an application id, or for any other page", async () => {
    vi.stubGlobal("fetch", fakeFetch({}).fetch);
    for (const path of ["/account/resume/not-an-id", `/account/resume/${ID}/more`, "/account/resume/%2F%2Fevil.test", `/account/application/${ID}`, "/account"]) {
      expect(kept(await proxy(req(path)))).toBe("");
    }
  });
});
