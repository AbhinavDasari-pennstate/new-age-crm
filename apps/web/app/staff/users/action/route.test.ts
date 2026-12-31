import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sealSession } from "@newage/core/auth";
import { ENV, fakeFetch } from "../../../../lib/test-support";
import { POST } from "./route";

const U = "22222222-2222-4222-8222-222222222222";
const now = () => Math.floor(Date.now() / 1000);
const cookie = (kind = "staff") => `na_session=${sealSession({ kind: kind as "staff", sub: "u1", accessToken: "AT", refreshToken: "RT", accessExp: now() + 3000, issuedAt: now() - 60, lastActive: now() - 10 }, ENV.SESSION_SECRET ?? "")}`;
const post = (fields: Record<string, string>, headers: Record<string, string> = { origin: "https://app.test", cookie: cookie() }) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return new NextRequest("https://app.test/staff/users/action", { method: "POST", body: form, headers });
};

beforeEach(() => { for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /staff/users/action", () => {
  it("calls the one api function the form names, as the signed-in person", async () => {
    const f = fakeFetch({ revoke_membership: { json: true } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ action: "revoke", membership_id: U }));
    expect(res.headers.get("location")).toBe("https://app.test/staff/users?done=revoke");
    expect(f.calls[0]?.url).toBe("https://sb.test/rest/v1/rpc/revoke_membership");
    expect(f.calls[0]?.headers.authorization).toBe("Bearer AT");
    expect(JSON.parse(f.calls[0]?.body ?? "{}")).toEqual({ p_membership_id: U });
  });
  it("shows the database's refusal as a code, whatever its text", async () => {
    vi.stubGlobal("fetch", fakeFetch({ offboard_staff: { status: 403, json: { code: "42501", message: "no one changes their own access" } } }).fetch);
    expect((await POST(post({ action: "offboard", staff_user_id: U }))).headers.get("location")).toBe("https://app.test/staff/users?error=self");
  });
  it("sends an empty programme choice back to its form with the role kept, and calls nothing", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(post({ action: "invite", email: "a@b.in", role: "SCR" }))).headers.get("location")).toBe("https://app.test/staff/users?error=programmes&on=invite&role=SCR");
    expect((await POST(post({ action: "grant", staff_user_id: U, role: "MOF" }))).headers.get("location")).toBe("https://app.test/staff/users?error=programmes&on=grant&role=MOF");
    expect(f.calls).toEqual([]);
  });
  it("refuses another site, a missing or applicant session, and an action it does not know", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(post({ action: "revoke", membership_id: U }, { origin: "https://evil.test", cookie: cookie() }))).status).toBe(403);
    expect((await POST(post({ action: "revoke", membership_id: U }, { origin: "https://app.test" }))).headers.get("location")).toBe("https://app.test/staff/sign-in");
    expect((await POST(post({ action: "revoke", membership_id: U }, { origin: "https://app.test", cookie: cookie("applicant") }))).headers.get("location")).toBe("https://app.test/staff/sign-in");
    expect((await POST(post({ action: "drop_everything" }))).headers.get("location")).toBe("https://app.test/staff/users?error=bad_input");
    expect(f.calls).toEqual([]);
  });
});
