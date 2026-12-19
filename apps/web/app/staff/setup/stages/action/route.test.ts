import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch, staffCookie } from "../../../../../lib/test-support";
import { POST } from "./route";

const TEAM = "99999999-9999-4999-8999-999999999991";
const PROG = "99999999-9999-4999-8999-999999999992";
const post = (fields: Record<string, string | string[]>, headers: Record<string, string> = { origin: "https://app.test", cookie: staffCookie() }) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) form.append(k, x);
  return new NextRequest("https://app.test/staff/setup/stages/action", { method: "POST", body: form, headers });
};
const location = (r: Response) => r.headers.get("location");
const sent = (calls: { body: string }[], i = 0): Record<string, unknown> => JSON.parse(calls[i]?.body ?? "{}");

beforeEach(() => { for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /staff/setup/stages/action", () => {
  it("seeds the default stages", async () => {
    const f = fakeFetch({ seed_default_stages: { json: { seeded: true } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "seed" })))).toBe("https://app.test/staff/setup/stages?done=seeded");
  });

  it("saves a stage with its reasons in English and Hindi", async () => {
    const f = fakeFetch({ save_stage: { json: { saved: true } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ intent: "stage", code: "lost", name_en: "Lost", name_hi: "खोया", position: "90", kind: "closed", active: "1", reasons: "fees | Fees too high | फ़ीस ज़्यादा है\nno_response | No response | जवाब नहीं" }));
    expect(location(res)).toBe("https://app.test/staff/setup/stages?done=saved");
    expect(sent(f.calls)).toEqual({
      p_id: null, p_code: "lost", p_name_en: "Lost", p_name_hi: "खोया", p_position: 90, p_kind: "closed", p_active: true,
      p_sub_reasons: [{ code: "fees", name_en: "Fees too high", name_hi: "फ़ीस ज़्यादा है" }, { code: "no_response", name_en: "No response", name_hi: "जवाब नहीं" }],
    });
  });

  it("refuses a reason line that is not in three parts, and a kind it does not know", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    const ok = { intent: "stage", code: "lost", name_en: "Lost", name_hi: "खोया", position: "90", kind: "closed", reasons: "" };
    expect(location(await POST(post({ ...ok, reasons: "fees | only two parts" })))).toBe("https://app.test/staff/setup/stages?error=bad_sub_reason");
    expect(location(await POST(post({ ...ok, kind: "sideways" })))).toBe("https://app.test/staff/setup/stages?error=bad_input");
    expect(location(await POST(post({ ...ok, position: "abc" })))).toBe("https://app.test/staff/setup/stages?error=bad_input");
    expect(f.calls).toEqual([]);
  });

  it("saves and deletes an assignment rule", async () => {
    const f = fakeFetch({ save_assignment_rule: { json: { saved: true } }, delete_assignment_rule: { json: { deleted: true } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "rule", name: "BBA desk", team: TEAM, programmes: [PROG, "junk"], priority: "10", active: "1" })))).toBe("https://app.test/staff/setup/stages?done=saved");
    expect(sent(f.calls)).toEqual({ p_id: null, p_name: "BBA desk", p_team_id: TEAM, p_programme_ids: [PROG], p_priority: 10, p_active: true });
    expect(location(await POST(post({ intent: "delete_rule", id: TEAM })))).toBe("https://app.test/staff/setup/stages?done=deleted");
    expect(sent(f.calls, 1)).toEqual({ p_id: TEAM });
    expect(location(await POST(post({ intent: "rule", name: "x", team: TEAM, priority: "0" })))).toBe("https://app.test/staff/setup/stages?error=bad_input");
  });

  it("shows the database's refusal (only the administrator sets up) as a code", async () => {
    vi.stubGlobal("fetch", fakeFetch({ seed_default_stages: { status: 403, json: { code: "42501", message: "nope" } } }).fetch);
    expect(location(await POST(post({ intent: "seed" })))).toBe("https://app.test/staff/setup/stages?error=forbidden");
  });

  it("refuses another site and a session that is not college sign-in", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(post({ intent: "seed" }, { origin: "https://evil.test", cookie: staffCookie() }))).status).toBe(403);
    expect(location(await POST(post({ intent: "seed" }, { origin: "https://app.test", cookie: staffCookie("email") })))).toBe("https://app.test/staff/sign-in?error=sso_required");
    expect(f.calls).toEqual([]);
  });
});
