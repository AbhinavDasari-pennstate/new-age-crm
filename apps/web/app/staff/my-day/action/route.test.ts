import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch, staffCookie } from "../../../../lib/test-support";
import { POST } from "./route";

const LEAD = "11111111-1111-4111-8111-111111111111";
const TASK = "77777777-7777-4777-8777-777777777777";
const post = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return new NextRequest("https://app.test/staff/my-day/action", { method: "POST", body: form, headers: { origin: "https://app.test", cookie: staffCookie() } });
};
const location = (r: Response) => r.headers.get("location");
const body = (c: { body: string } | undefined) => JSON.parse(c?.body ?? "{}");

beforeEach(() => { for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /staff/my-day/action", () => {
  it("sets a suggestion aside with the reason the person picked", async () => {
    const f = fakeFetch({ dismiss_suggestion: { json: { dismissed: true, version: 1 } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ intent: "dismiss", lead: LEAD, rule: "follow_up_overdue", reason: "already_done" }));
    expect(location(res)).toBe("https://app.test/staff/my-day?done=suggestion_set");
    expect(body(f.calls[0])).toEqual({ p_lead_id: LEAD, p_rule: "follow_up_overdue", p_reason: "already_done" });
  });

  it("snooze moves the follow-up a day on when the lead has one", async () => {
    const f = fakeFetch({ update_follow_up: { json: { updated: true } } });
    vi.stubGlobal("fetch", f.fetch);
    const before = Date.now();
    expect(location(await POST(post({ intent: "snooze", lead: LEAD, rule: "follow_up_today", task: TASK })))).toBe("https://app.test/staff/my-day?done=snoozed");
    const sent = body(f.calls[0]);
    expect(sent).toMatchObject({ p_task_id: TASK, p_action: "reschedule" });
    expect(Date.parse(sent.p_due_at) - before).toBeGreaterThanOrEqual(24 * 3600_000 - 5000);
  });

  it("snooze with no follow-up to move sets the suggestion aside as the wrong time", async () => {
    const f = fakeFetch({ dismiss_suggestion: { json: { dismissed: true, version: 1 } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "snooze", lead: LEAD, rule: "quiet" })))).toBe("https://app.test/staff/my-day?done=snoozed");
    expect(body(f.calls[0])).toEqual({ p_lead_id: LEAD, p_rule: "quiet", p_reason: "wrong_time" });
  });

  it("shows a refusal as a code and calls nothing for input it does not know", async () => {
    const f = fakeFetch({ dismiss_suggestion: { json: { dismissed: false, code: "no_access" } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "dismiss", lead: LEAD, rule: "quiet", reason: "other" })))).toBe("https://app.test/staff/my-day?error=no_access");
    const before = f.calls.length;
    for (const bad of [
      { intent: "dismiss", lead: "x", rule: "quiet", reason: "other" },
      { intent: "dismiss", lead: LEAD, rule: "made_up", reason: "other" },
      { intent: "dismiss", lead: LEAD, rule: "quiet", reason: "because" },
      { intent: "erase", lead: LEAD, rule: "quiet", reason: "other" },
    ]) expect(location(await POST(post(bad)))).toBe("https://app.test/staff/my-day?error=bad_input");
    expect(f.calls.length).toBe(before);
  });
});
