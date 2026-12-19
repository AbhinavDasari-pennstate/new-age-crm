import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch, staffCookie } from "../../../../lib/test-support";
import { POST } from "./route";

const TASK = "77777777-7777-4777-8777-777777777777";
const post = (fields: Record<string, string>, headers: Record<string, string> = { origin: "https://app.test", cookie: staffCookie() }) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return new NextRequest("https://app.test/staff/follow-ups/action", { method: "POST", body: form, headers });
};
const location = (r: Response) => r.headers.get("location");

beforeEach(() => { for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /staff/follow-ups/action", () => {
  it("marks a follow-up done and comes back to the page it was on", async () => {
    const f = fakeFetch({ update_follow_up: { json: { updated: true } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ intent: "done", task: TASK, back: "/staff/follow-ups?view=today" }));
    expect(location(res)).toBe("https://app.test/staff/follow-ups?view=today&done=follow_done");
    expect(JSON.parse(f.calls[0]?.body ?? "{}")).toEqual({ p_task_id: TASK, p_action: "done", p_due_at: null });
  });

  it("moves one to a typed time, or to the same time tomorrow", async () => {
    const f = fakeFetch({ update_follow_up: { json: { updated: true } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "move", task: TASK, when: "2026-12-22T10:00" })))).toBe("https://app.test/staff/follow-ups?done=rescheduled");
    expect(JSON.parse(f.calls[0]?.body ?? "{}")).toEqual({ p_task_id: TASK, p_action: "reschedule", p_due_at: "2026-12-22T04:30:00.000Z" });
    await POST(post({ intent: "move", task: TASK, was: "2026-12-20T04:30:00.000Z", days: "1" }));
    expect(JSON.parse(f.calls[1]?.body ?? "{}").p_due_at).toBe("2026-12-21T04:30:00.000Z");
  });

  it("shows a refusal as a code, and refuses what it cannot read", async () => {
    const f = fakeFetch({ update_follow_up: { json: { updated: false, code: "not_permitted" } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "done", task: TASK })))).toBe("https://app.test/staff/follow-ups?error=not_permitted");
    const before = f.calls.length;
    for (const bad of [{ intent: "done", task: "x" } as Record<string, string>, { intent: "move", task: TASK }, { intent: "move", task: TASK, when: "soon" }, { intent: "delete", task: TASK }]) {
      expect(location(await POST(post(bad)))).toBe("https://app.test/staff/follow-ups?error=bad_input");
    }
    expect(f.calls.length).toBe(before);
  });

  it("refuses another site and a session that is not college sign-in", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(post({ intent: "done", task: TASK }, { origin: "https://evil.test", cookie: staffCookie() }))).status).toBe(403);
    expect(location(await POST(post({ intent: "done", task: TASK }, { origin: "https://app.test", cookie: staffCookie("email") })))).toBe("https://app.test/staff/sign-in?error=sso_required");
    expect(f.calls).toEqual([]);
  });
});
