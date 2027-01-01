import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CAMPAIGN_FORM_COOKIE, keptCampaignForm } from "../../../../lib/campaign-form";
import { ENV, fakeFetch, staffCookie } from "../../../../lib/test-support";
import { POST } from "./route";

const ID = "99999999-9999-4999-8999-999999999991";
const VIEW = "99999999-9999-4999-8999-999999999992";
const TPL = "99999999-9999-4999-8999-999999999993";
// api.campaign gave this; it goes back exactly, microseconds and all.
const SEEN = "2027-01-01T04:05:06.123456+00:00";
const LIST = "https://app.test/staff/campaigns";

const post = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  return new NextRequest(`${LIST}/action`, { method: "POST", body: form, headers: { origin: "https://app.test", cookie: staffCookie() } });
};
const location = (r: Response) => r.headers.get("location");
const sent = (calls: { body: string }[], i = 0) => JSON.parse(calls[i]?.body ?? "{}") as Record<string, unknown>;
const kept = (r: Response) => keptCampaignForm(/=([^;]*)/.exec(r.headers.getSetCookie().find((s) => s.startsWith(`${CAMPAIGN_FORM_COOKIE}=`)) ?? "")?.[1], ENV.SESSION_SECRET ?? "");
const stub = (routes: Parameters<typeof fakeFetch>[0]) => {
  const f = fakeFetch(routes);
  vi.stubGlobal("fetch", f.fetch);
  return f;
};

beforeEach(() => { for (const [k, v] of Object.entries({ ...ENV, MESSAGING_PROVIDER: "local", APP_ENV: "test" })) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /staff/campaigns/action", () => {
  it("saves a new draft, and on an existing one keeps the copy of the view when none is chosen (a null view id, never an empty one)", async () => {
    const f = stub({ save_campaign: { json: { saved: true, id: ID } } });
    expect(location(await POST(post({ intent: "save", name: " Open day ", view_id: VIEW, template_id: TPL })))).toBe(`${LIST}/${ID}?done=saved`);
    expect(sent(f.calls)).toEqual({ p_id: null, p_seen: null, p_fields: { name: "Open day", view_id: VIEW, template_id: TPL } });
    await POST(post({ intent: "save", id: ID, seen: SEEN, name: "x", view_id: "", template_id: TPL }));
    expect(sent(f.calls, 1)).toEqual({ p_id: ID, p_seen: SEEN, p_fields: { name: "x", view_id: null, template_id: TPL } });
  });

  it("sends the start time typed in India time as an instant, and none as null, with p_seen unchanged", async () => {
    const f = stub({ send_campaign: { json: { sent: true, id: ID, audience: 3 } } });
    expect(location(await POST(post({ intent: "send", id: ID, seen: SEEN, confirm: "1", at: "2027-07-05T10:30" })))).toBe(`${LIST}/${ID}?done=scheduled`);
    expect(location(await POST(post({ intent: "send", id: ID, seen: SEEN, confirm: "1", at: "" })))).toBe(`${LIST}/${ID}?done=sent`);
    expect(sent(f.calls)).toEqual({ p_id: ID, p_seen: SEEN, p_at: "2027-07-05T05:00:00.000Z" });
    expect(sent(f.calls, 1)).toEqual({ p_id: ID, p_seen: SEEN, p_at: null });
  });

  it("does not send without the box ticked or with a time that is not one, and brings the time back", async () => {
    const f = stub({});
    const unticked = await POST(post({ intent: "send", id: ID, seen: SEEN, at: "2027-07-05T10:30" }));
    expect(location(unticked)).toBe(`${LIST}/${ID}?error=confirm`);
    expect(kept(unticked)).toMatchObject({ intent: "send", id: ID, at: "2027-07-05T10:30" });
    expect(location(await POST(post({ intent: "send", id: ID, seen: SEEN, confirm: "1", at: "tomorrow" })))).toBe(`${LIST}/${ID}?error=bad_time`);
    expect(f.calls).toEqual([]);
  });

  it("sends a test to the typed reference and stops a campaign", async () => {
    const f = stub({ test_campaign: { json: { tested: true, id: TPL } }, stop_campaign: { json: { stopped: true, id: ID, n: 4 } } });
    expect(location(await POST(post({ intent: "test", id: ID, seen: SEEN, ref: " NA-26-000001 " })))).toBe(`${LIST}/${ID}?done=test_queued`);
    expect(sent(f.calls)).toEqual({ p_id: ID, p_seen: SEEN, p_enquiry_ref: "NA-26-000001" });
    expect(location(await POST(post({ intent: "stop", id: ID })))).toBe(`${LIST}/${ID}?done=stopped`);
    expect(sent(f.calls, 1)).toEqual({ p_id: ID });
  });

  it("queues nothing while sending is switched off, and still saves and stops", async () => {
    vi.stubEnv("MESSAGING_PROVIDER", "none");
    const f = stub({ save_campaign: { json: { saved: true, id: ID } }, stop_campaign: { json: { stopped: true, id: ID, n: 4 } } });
    expect(location(await POST(post({ intent: "send", id: ID, seen: SEEN, confirm: "1", at: "" })))).toBe(`${LIST}/${ID}?error=sending_off`);
    expect(location(await POST(post({ intent: "test", id: ID, seen: SEEN, ref: "NA-26-000001" })))).toBe(`${LIST}/${ID}?error=sending_off`);
    expect(f.calls).toEqual([]);
    expect(location(await POST(post({ intent: "save", id: ID, seen: SEEN, name: "x", view_id: "", template_id: TPL })))).toBe(`${LIST}/${ID}?done=saved`);
    expect(location(await POST(post({ intent: "stop", id: ID })))).toBe(`${LIST}/${ID}?done=stopped`);
  });

  it("brings a reference back only when it names nobody, so a real one is never put on the page", async () => {
    stub({ test_campaign: { json: { tested: false, code: "no_profile" } } });
    expect(kept(await POST(post({ intent: "test", id: ID, seen: SEEN, ref: "NA-26-999999" })))?.ref).toBe("NA-26-999999");
    stub({ test_campaign: { json: { tested: false, code: "no_opt_in" } } });
    const refused = await POST(post({ intent: "test", id: ID, seen: SEEN, ref: "NA-26-000001" }));
    expect(location(refused)).toBe(`${LIST}/${ID}?error=no_opt_in`);
    expect(kept(refused)?.ref).toBe("");
  });

  it("goes back to the form it came from with each refusal of the database and what was typed", async () => {
    stub({ save_campaign: { json: { saved: false, code: "bad_name" } } });
    const fresh = await POST(post({ intent: "save", name: "", view_id: VIEW, template_id: TPL }));
    expect(location(fresh)).toBe(`${LIST}/new?error=bad_name`);
    expect(kept(fresh)).toMatchObject({ intent: "save", id: "", view_id: VIEW, template_id: TPL });
    const old = await POST(post({ intent: "save", id: ID, seen: SEEN, name: "n", view_id: "", template_id: TPL }));
    expect(location(old)).toBe(`${LIST}/${ID}?error=bad_name`);
    stub({ send_campaign: { json: { sent: false, code: "not_found" } } });
    expect(location(await POST(post({ intent: "send", id: ID, seen: SEEN, confirm: "1" })))).toBe(`${LIST}?error=not_found`);
    stub({ send_campaign: { json: { sent: false, code: "cannot_send" } } });
    expect(location(await POST(post({ intent: "send", id: ID, seen: SEEN, confirm: "1" })))).toBe(`${LIST}/${ID}?error=cannot_send`);
  });

  it("refuses an intent it does not know, and a move without an id or the time it was read, without asking the database", async () => {
    const f = stub({});
    expect(location(await POST(post({ intent: "delete", id: ID })))).toBe(`${LIST}/${ID}?error=bad_input`);
    expect(location(await POST(post({ intent: "send", id: ID, confirm: "1" })))).toBe(`${LIST}/${ID}?error=bad_input`);
    expect(location(await POST(post({ intent: "stop", id: "no" })))).toBe(`${LIST}?error=bad_input`);
    expect(f.calls).toEqual([]);
  });
});
