import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sealSession } from "@newage/core/auth";
import { ENV, fakeFetch, tokenResponse } from "../../../../lib/test-support";
import { POST } from "./route";

const FACTOR = "11111111-1111-4111-8111-111111111111";
const now = () => Math.floor(Date.now() / 1000);
const staffCookie = (extra = {}) => `na_session=${sealSession({ kind: "staff", sub: "u1", accessToken: "AT", refreshToken: "RT", accessExp: now() + 3000, issuedAt: now() - 60, lastActive: now() - 10, ...extra }, ENV.SESSION_SECRET ?? "")}`;
const post = (fields: Record<string, string>, headers: Record<string, string> = { origin: "https://app.test", cookie: staffCookie() }) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return new NextRequest("https://app.test/staff/mfa/verify", { method: "POST", body: form, headers });
};

// The session is sealed with now() and its issue time is read back against now(): on a clock that moves, a second boundary between the two fails the
// run. The date is held still for each test (only Date: timers and the awaits of the fake fetch run as they are) and given back after.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-20T09:00:00Z"));
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /staff/mfa/verify", () => {
  it("challenges, verifies, and swaps in the aal2 session without moving the absolute clock", async () => {
    const f = fakeFetch({ "/challenge": { json: { id: "ch1" } }, "/verify": { json: tokenResponse({ aal: "aal2", exp: 9999999999 }) } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ factor_id: FACTOR, code: "654 321" }));
    expect(res.headers.get("location")).toBe("https://app.test/staff");
    expect(f.calls.every((c) => c.headers.authorization === "Bearer AT")).toBe(true);
    expect(JSON.parse(f.calls[1]?.body ?? "{}")).toEqual({ challenge_id: "ch1", code: "654321" });
    const sealed = (res.headers.getSetCookie().find((c) => c.startsWith("na_session=")) ?? "").split(";")[0]?.slice("na_session=".length) ?? "";
    const data = JSON.parse(Buffer.from(sealed.split(".")[0] ?? "", "base64url").toString()) as { issuedAt: number };
    expect(data.issuedAt).toBe(now() - 60);
  });
  it("keeps the language of the session it replaces", async () => {
    vi.stubGlobal("fetch", fakeFetch({ "/challenge": { json: { id: "ch1" } }, "/verify": { json: tokenResponse({ aal: "aal2", exp: 9999999999 }) } }).fetch);
    const res = await POST(post({ factor_id: FACTOR, code: "654321" }, { origin: "https://app.test", cookie: staffCookie({ lang: "hi" }) }));
    const sealed = (res.headers.getSetCookie().find((c) => c.startsWith("na_session=")) ?? "").split(";")[0]?.slice("na_session=".length) ?? "";
    expect((JSON.parse(Buffer.from(sealed.split(".")[0] ?? "", "base64url").toString()) as { lang?: string }).lang).toBe("hi");
  });
  it("keeps the old session and says so when the code is wrong", async () => {
    const f = fakeFetch({ "/challenge": { json: { id: "ch1" } }, "/verify": { status: 400, json: {} } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ factor_id: FACTOR, code: "000000" }));
    expect(res.headers.get("location")).toBe("https://app.test/staff/mfa?error=invalid");
    expect(res.headers.getSetCookie()).toEqual([]);
  });
  it("refuses another site, no session, a staff session that is not staff, and a malformed factor or code", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(post({ factor_id: FACTOR, code: "123456" }, { origin: "https://evil.test", cookie: staffCookie() }))).status).toBe(403);
    expect((await POST(post({ factor_id: FACTOR, code: "123456" }, { origin: "https://app.test" }))).headers.get("location")).toBe("https://app.test/staff/sign-in");
    expect((await POST(post({ factor_id: FACTOR, code: "123456" }, { origin: "https://app.test", cookie: staffCookie({ kind: "applicant" }) }))).headers.get("location")).toBe("https://app.test/staff/sign-in");
    expect((await POST(post({ factor_id: "../x", code: "123456" }))).headers.get("location")).toBe("https://app.test/staff/mfa?error=invalid");
    expect((await POST(post({ factor_id: FACTOR, code: "12" }))).headers.get("location")).toBe("https://app.test/staff/mfa?error=invalid");
    expect(f.calls).toEqual([]);
  });
});
