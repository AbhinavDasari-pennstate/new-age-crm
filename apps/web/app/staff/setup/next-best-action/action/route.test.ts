import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV, fakeFetch, staffCookie } from "../../../../../lib/test-support";
import { POST } from "./route";

const form = (over: Record<string, string> = {}) => ({
  place_follow_up_overdue: "1", place_follow_up_today: "2", place_chase_fee: "3", place_remind_draft: "4", place_call_new: "5", place_quiet: "6",
  on_follow_up_overdue: "1", on_follow_up_today: "1", on_chase_fee: "1", on_remind_draft: "1", on_call_new: "1", on_quiet: "1",
  call_after_hours: "4", quiet_days: "3", dismiss_days: "7", remind_days: "5", note: "", ...over,
});
const post = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return new NextRequest("https://app.test/staff/setup/next-best-action/action", { method: "POST", body: f, headers: { origin: "https://app.test", cookie: staffCookie() } });
};
const location = (r: Response) => r.headers.get("location");

beforeEach(() => { for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /staff/setup/next-best-action/action", () => {
  it("publishes the order and the settings as the next version", async () => {
    const f = fakeFetch({ publish_nba_rules: { json: { published: true, version: 2 } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post(form({ place_quiet: "1", place_follow_up_overdue: "2", place_follow_up_today: "3", place_chase_fee: "4", place_remind_draft: "5", place_call_new: "6", on_call_new: "", note: "quiet first" })));
    expect(location(res)).toBe("https://app.test/staff/setup/next-best-action?done=nba_published");
    expect(JSON.parse(f.calls[0]?.body ?? "{}")).toEqual({
      p_rules: [{ code: "quiet", enabled: true }, { code: "follow_up_overdue", enabled: true }, { code: "follow_up_today", enabled: true }, { code: "chase_fee", enabled: true }, { code: "remind_draft", enabled: true }, { code: "call_new", enabled: false }],
      p_params: { call_after_hours: 4, quiet_days: 3, dismiss_days: 7, remind_days: 5 },
      p_note: "quiet first",
    });
  });

  it("refuses an order that gives two rules the same place, or a setting out of range, before the database is called", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post(form({ place_quiet: "1" }))))).toBe("https://app.test/staff/setup/next-best-action?error=invalid");
    expect(location(await POST(post(form({ call_after_hours: "500" }))))).toBe("https://app.test/staff/setup/next-best-action?error=invalid");
    expect(location(await POST(post(form({ quiet_days: "x" }))))).toBe("https://app.test/staff/setup/next-best-action?error=invalid");
    expect(f.calls).toEqual([]);
  });

  it("shows the database's refusal (only the administrator may publish)", async () => {
    const f = fakeFetch({ publish_nba_rules: { json: { published: false, code: "not_permitted" } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post(form())))).toBe("https://app.test/staff/setup/next-best-action?error=not_permitted");
  });
});
