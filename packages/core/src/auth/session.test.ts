import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { decodeClaims, isStaffSso, openSession, sealSession, sessionPolicy, touchSession, type SessionData } from "./session";

const SECRET = "session-secret-for-tests";
const T0 = 1_800_000_000;
const make = (over: Partial<SessionData> = {}): SessionData => ({
  kind: "applicant", sub: "u1", accessToken: "a.b.c", refreshToken: "r", accessExp: T0 + 3600, issuedAt: T0, lastActive: T0, ...over,
});

describe("session policy", () => {
  it("is 30 minutes idle and 7 days absolute for applicants (blueprint section 5)", () => {
    expect(sessionPolicy.applicant).toEqual({ idleSeconds: 30 * 60, absoluteSeconds: 7 * 24 * 3600 });
  });
  it("is 30 minutes idle and 12 hours absolute for staff (this milestone's default)", () => {
    expect(sessionPolicy.staff).toEqual({ idleSeconds: 30 * 60, absoluteSeconds: 12 * 3600 });
  });
});

describe("openSession", () => {
  it("round-trips a session", () => {
    const s = make();
    const r = openSession(sealSession(s, SECRET), SECRET, T0 + 10);
    expect(r).toEqual({ ok: true, session: s });
  });

  it("ends at the idle limit, not before", () => {
    const sealed = sealSession(make(), SECRET);
    expect(openSession(sealed, SECRET, T0 + 30 * 60 - 1).ok).toBe(true);
    expect(openSession(sealed, SECRET, T0 + 30 * 60)).toMatchObject({ ok: false, reason: "idle" });
  });

  it("ends at the absolute limit even when the person never went idle", () => {
    // Active every ten minutes for seven days: the last activity is fresh, the session is still too old.
    const sealed = sealSession(make({ lastActive: T0 + 7 * 24 * 3600 - 600 }), SECRET);
    expect(openSession(sealed, SECRET, T0 + 7 * 24 * 3600 - 1).ok).toBe(true);
    expect(openSession(sealed, SECRET, T0 + 7 * 24 * 3600)).toMatchObject({ ok: false, reason: "absolute" });
  });

  it("ends a staff session after 12 hours", () => {
    const sealed = sealSession(make({ kind: "staff", lastActive: T0 + 12 * 3600 - 60 }), SECRET);
    expect(openSession(sealed, SECRET, T0 + 12 * 3600 - 1).ok).toBe(true);
    expect(openSession(sealed, SECRET, T0 + 12 * 3600)).toMatchObject({ ok: false, reason: "absolute" });
  });

  it("calls a session that is both idle and old, absolute", () => {
    const sealed = sealSession(make(), SECRET);
    expect(openSession(sealed, SECRET, T0 + 8 * 24 * 3600)).toMatchObject({ ok: false, reason: "absolute" });
  });

  it("refuses a cookie signed with another secret, a changed payload, and rubbish", () => {
    const sealed = sealSession(make(), SECRET);
    expect(openSession(sealed, "another", T0 + 1)).toEqual({ ok: false, reason: "tampered" });
    const [payload, sig] = sealed.split(".") as [string, string];
    const forged = Buffer.from(JSON.stringify({ ...make(), kind: "staff", lastActive: T0 + 1_000_000 })).toString("base64url");
    expect(openSession(`${forged}.${sig}`, SECRET, T0 + 1)).toEqual({ ok: false, reason: "tampered" });
    expect(openSession(`${payload}.`, SECRET, T0 + 1)).toEqual({ ok: false, reason: "tampered" });
    for (const junk of ["", "x", "a.b.c", "....", `${payload}`]) expect(openSession(junk, SECRET, T0 + 1).ok).toBe(false);
  });

  it("refuses a validly signed cookie whose contents are not a session", () => {
    const sealed = sealSession({ ...make(), kind: "admin" as unknown as "staff" }, SECRET);
    expect(openSession(sealed, SECRET, T0 + 1)).toEqual({ ok: false, reason: "malformed" });
  });

  it("hands back the expired session so the caller can end it at Supabase Auth too", () => {
    const sealed = sealSession(make(), SECRET);
    const r = openSession(sealed, SECRET, T0 + 31 * 60);
    expect(r).toMatchObject({ ok: false, reason: "idle", session: { sub: "u1", refreshToken: "r" } });
  });

  it("never lets an empty secret open anything, even a cookie signed with an empty key", () => {
    expect(openSession(sealSession(make(), SECRET), "", T0 + 1).ok).toBe(false);
    expect(() => sealSession(make(), "")).toThrow();
    const payload = Buffer.from(JSON.stringify(make())).toString("base64url");
    const forged = `${payload}.${createHmac("sha256", "").update(payload).digest("base64url")}`;
    expect(openSession(forged, "", T0 + 1).ok).toBe(false);
  });
});

describe("page language", () => {
  it("travels in the session, so a sign-out or an expiry can answer in the person's language", () => {
    const s = make({ lang: "hi" });
    expect(openSession(sealSession(s, SECRET), SECRET, T0 + 10)).toEqual({ ok: true, session: s });
    expect(touchSession(s, T0 + 20).lang).toBe("hi");
    const expired = openSession(sealSession(s, SECRET), SECRET, T0 + 31 * 60);
    expect(expired).toMatchObject({ ok: false, reason: "idle", session: { lang: "hi" } });
  });
  it("is optional, and a language we do not have is not a session", () => {
    expect(openSession(sealSession(make(), SECRET), SECRET, T0 + 10).ok).toBe(true);
    expect(openSession(sealSession(make({ lang: "fr" as never }), SECRET), SECRET, T0 + 10)).toEqual({ ok: false, reason: "malformed" });
  });
});

describe("touchSession", () => {
  it("moves only the last activity, so the absolute limit does not slide", () => {
    const s = touchSession(make(), T0 + 600);
    expect(s.lastActive).toBe(T0 + 600);
    expect(s.issuedAt).toBe(T0);
  });
});

describe("decodeClaims", () => {
  const jwt = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
  it("reads the level and expiry out of an access token, for routing only", () => {
    expect(decodeClaims(jwt({ aal: "aal2", exp: 5, sub: "x", amr: [{ method: "totp" }] }))).toMatchObject({ aal: "aal2", exp: 5, sub: "x" });
  });
  it("returns an empty object for anything else", () => {
    expect(decodeClaims("nonsense")).toEqual({});
    expect(decodeClaims("a.!!!.c")).toEqual({});
  });
});

describe("isStaffSso (R1-M4 follow-up 15)", () => {
  it("is true for college SSO and nothing else", () => {
    expect(isStaffSso({ app_metadata: { provider: "google" } })).toBe(true);
    expect(isStaffSso({ app_metadata: { provider: "azure" } })).toBe(true);
    for (const provider of ["email", "phone", "github", "", undefined]) expect(isStaffSso({ app_metadata: { provider } })).toBe(false);
    expect(isStaffSso({})).toBe(false);
  });
});
