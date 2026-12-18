import { Envelope, LocalKeyProvider } from "@newage/core/crypto";
import { openNote } from "@newage/core/leads";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cryptoEnv, ENV, fakeFetch, staffCookie, TEST_KEY_ROOT } from "../../../../lib/test-support";
import { POST } from "./route";

const LEAD = "33333333-3333-4333-8333-333333333333";
const OTHER = "44444444-4444-4444-8444-444444444444";
const OWNER = "55555555-5555-4555-8555-555555555555";
const PROG = "66666666-6666-4666-8666-666666666666";
const post = (fields: Record<string, string | string[]>, headers: Record<string, string> = { origin: "https://app.test", cookie: staffCookie() }) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) form.append(k, x);
  return new NextRequest("https://app.test/staff/leads/action", { method: "POST", body: form, headers });
};
const body = (calls: { body: string }[], i = 0): Record<string, unknown> => JSON.parse(calls[i]?.body ?? "{}");
const location = (r: Response) => r.headers.get("location");

beforeEach(async () => {
  for (const [k, v] of Object.entries({ ...ENV, ...(await cryptoEnv()) })) vi.stubEnv(k, v);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// The note the page would open later: the same key, the lead's id bound in.
const opener = new Envelope(new LocalKeyProvider(TEST_KEY_ROOT), "stjohns");

describe("create a lead", () => {
  const adult = { intent: "create", dob: "2001-02-03", first_name: "Asha", last_name: "Rao", phone: "98765 43210", email: "Asha@Example.com", programme: PROG, source: "walk-in", assign: "1" };

  it("sends ciphertext, a blind index and a mask, never the number, and goes to the new lead", async () => {
    const f = fakeFetch({ create_lead: (c) => ({ json: { created: true, id: JSON.parse(c.body).p_id, enquiry_ref: "NA-26-000001", assigned: true } }) });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post(adult));
    const sent = body(f.calls);
    expect(location(res)).toBe(`https://app.test/staff/leads/${sent.p_id}?done=created`);
    expect(f.calls[0]?.url).toBe("https://sb.test/rest/v1/rpc/create_lead");
    expect(sent.p_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent.p_phone_masked).toBe("98xxxxxx10");
    expect(sent.p_phone_bidx).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(sent.p_programme_ids).toEqual([PROG]);
    expect(sent.p_assign_now).toBe(true);
    expect(f.calls[0]?.body).not.toContain("9876543210");
    expect(f.calls[0]?.body.toLowerCase()).not.toContain("asha@example.com");
  });

  it("stores and sends nothing for someone under 18 and gives the parent-start page", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ ...adult, dob: new Date(Date.now() - 17 * 365.25 * 86_400_000).toISOString().slice(0, 10) }));
    expect(location(res)).toBe(`https://app.test/staff/leads/new?minor=1&programme=${PROG}`);
    expect(f.calls).toEqual([]);
  });

  it("goes to the parent-start page too when the database says minor", async () => {
    vi.stubGlobal("fetch", fakeFetch({ create_lead: { json: { created: false, code: "minor" } } }).fetch);
    expect(location(await POST(post(adult)))).toBe(`https://app.test/staff/leads/new?minor=1&programme=${PROG}`);
  });

  it("checks the form before it calls the database", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ ...adult, dob: "" })))).toBe("https://app.test/staff/leads/new?error=dob_required");
    expect(location(await POST(post({ ...adult, first_name: "" })))).toBe("https://app.test/staff/leads/new?dob=2001-02-03&error=name_required");
    expect(location(await POST(post({ ...adult, phone: "12345" })))).toBe("https://app.test/staff/leads/new?dob=2001-02-03&error=bad_phone");
    expect(location(await POST(post({ ...adult, email: "not-an-email" })))).toBe("https://app.test/staff/leads/new?dob=2001-02-03&error=bad_email");
    expect(location(await POST(post({ ...adult, phone: "", email: "" })))).toBe("https://app.test/staff/leads/new?dob=2001-02-03&error=contact_required");
    expect(f.calls).toEqual([]);
  });

  it("says so when the server has no contact key, and sends nothing", async () => {
    vi.stubEnv("BLIND_INDEX_KEY_WRAPPED", "");
    vi.stubEnv("APP_ENV", "production");
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post(adult)))).toBe("https://app.test/staff/leads/new?dob=2001-02-03&error=crypto");
    expect(f.calls).toEqual([]);
  });
});

describe("work on a lead", () => {
  it("logs a call with the note sealed under the lead, never in the clear", async () => {
    const f = fakeFetch({ log_interaction: { json: { logged: true } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ intent: "log", lead: LEAD, kind: "call", direction: "outbound", outcome: "connected", minutes: "4", note: "wants the evening batch", back: `/staff/leads/${LEAD}` }));
    expect(location(res)).toBe(`https://app.test/staff/leads/${LEAD}?done=logged`);
    const sent = body(f.calls);
    expect(sent).toMatchObject({ p_lead_id: LEAD, p_kind: "call", p_direction: "outbound", p_outcome: "connected", p_duration_seconds: 240 });
    expect(f.calls[0]?.body).not.toContain("evening batch");
    expect(await openNote(opener, LEAD, sent.p_body_enc as string)).toBe("wants the evening batch");
    // Bound to the lead: the same ciphertext under another lead's id does not open.
    await expect(openNote(opener, OTHER, sent.p_body_enc as string)).rejects.toThrow();
  });

  it("refuses a kind, outcome or length it does not know", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    for (const bad of [{ kind: "carrier_pigeon" } as Record<string, string>, { outcome: "maybe" }, { minutes: "-3" }, { minutes: "9999" }]) {
      expect(location(await POST(post({ intent: "log", lead: LEAD, kind: "call", ...bad })))).toBe(`https://app.test/staff/leads/${LEAD}?error=bad_input`);
    }
    expect(f.calls).toEqual([]);
  });

  it("schedules a follow-up at the time typed, in India time, with the note sealed", async () => {
    const f = fakeFetch({ schedule_follow_up: { json: { scheduled: true } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ intent: "schedule", lead: LEAD, when: "2026-12-21T16:30", note: "send fee sheet" }));
    expect(location(res)).toBe(`https://app.test/staff/leads/${LEAD}?done=scheduled`);
    const sent = body(f.calls);
    expect(sent.p_due_at).toBe("2026-12-21T11:00:00.000Z");
    expect(f.calls[0]?.body).not.toContain("fee sheet");
    expect(await openNote(opener, LEAD, sent.p_note_enc as string)).toBe("send fee sheet");
    expect(location(await POST(post({ intent: "schedule", lead: LEAD, when: "tomorrow" })))).toBe(`https://app.test/staff/leads/${LEAD}?error=bad_input`);
  });

  it("changes the stage of one lead or of the ticked ones, and shows a refusal as its code", async () => {
    const f = fakeFetch({ change_stage: (c) => ({ json: JSON.parse(c.body).p_lead_ids.length > 1 ? { changed: 0, skipped: 2, code: "not_permitted" } : { changed: 1, skipped: 0 } }) });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "stage", lead: LEAD, stage: "lost", sub_reason: "fees" })))).toBe(`https://app.test/staff/leads/${LEAD}?done=stage`);
    expect(body(f.calls)).toEqual({ p_lead_ids: [LEAD], p_stage: "lost", p_sub_reason: "fees" });
    const res = await POST(post({ intent: "stage", ids: [LEAD, OTHER], stage: "lost", back: "/staff/leads?q=asha" }));
    expect(location(res)).toBe("https://app.test/staff/leads?q=asha&error=not_permitted");
    expect(body(f.calls, 1).p_lead_ids).toEqual([LEAD, OTHER]);
    expect(location(await POST(post({ intent: "stage", ids: [LEAD] })))).toBe("https://app.test/staff/leads?error=bad_input");
  });

  it("assigns the ticked leads to one person, and ignores anything in the ids that is not an id", async () => {
    const f = fakeFetch({ assign_leads: { json: { assigned: 2 } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ intent: "assign", ids: [LEAD, "not-an-id", OTHER], owner: OWNER }));
    expect(location(res)).toBe("https://app.test/staff/leads?done=assigned");
    expect(body(f.calls)).toEqual({ p_lead_ids: [LEAD, OTHER], p_owner_id: OWNER });
    expect(location(await POST(post({ intent: "assign", ids: [LEAD] })))).toBe("https://app.test/staff/leads?error=bad_input");
  });

  it("saves details, and writes a changed phone only through protectContact", async () => {
    const f = fakeFetch({ update_lead: { json: { updated: true } }, update_lead_contact: { json: { updated: true } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "details", lead: LEAD, first_name: "Asha", last_name: "Rao", state: "Kerala", city: "Kochi", source: "call", programme: PROG })))).toBe(`https://app.test/staff/leads/${LEAD}?done=details`);
    expect(body(f.calls)).toEqual({ p_id: LEAD, p_fields: { first_name: "Asha", last_name: "Rao", state: "Kerala", city: "Kochi", source: "call", programme_ids: [PROG] } });
    expect(location(await POST(post({ intent: "contact", lead: LEAD, phone: "+91 98765 43210" })))).toBe(`https://app.test/staff/leads/${LEAD}?done=contact`);
    const sent = body(f.calls, 1);
    expect(f.calls[1]?.url).toBe("https://sb.test/rest/v1/rpc/update_lead_contact");
    expect(sent.p_id).toBe(LEAD);
    expect(sent.p_phone_masked).toBe("98xxxxxx10");
    expect(f.calls[1]?.body).not.toContain("98765");
    expect(location(await POST(post({ intent: "contact", lead: LEAD })))).toBe(`https://app.test/staff/leads/${LEAD}?error=bad_input`);
  });

  it("keeps and removes views, with the filters read from the form", async () => {
    const f = fakeFetch({ save_view: { json: { saved: true } }, delete_saved_view: { json: true } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "save_view", name: "Cold, Kerala", stage: "contacted", state: "Kerala", share: "1" })))).toBe("https://app.test/staff/leads?done=view_saved");
    expect(body(f.calls)).toMatchObject({ p_name: "Cold, Kerala", p_share: true, p_filters: { stage: "contacted", state: "Kerala" } });
    expect(location(await POST(post({ intent: "delete_view", view: LEAD })))).toBe("https://app.test/staff/leads?done=view_deleted");
    expect(body(f.calls, 1)).toEqual({ p_id: LEAD });
  });

  it("shows the database's refusal as a code and never sends the person anywhere else", async () => {
    vi.stubGlobal("fetch", fakeFetch({ log_interaction: { status: 403, json: { code: "42501", message: "permission denied for table interactions" } } }).fetch);
    expect(location(await POST(post({ intent: "log", lead: LEAD, kind: "note", back: "https://evil.test/x" })))).toBe(`https://app.test/staff/leads/${LEAD}?error=forbidden`);
  });
});

describe("who may post", () => {
  it("refuses another site, no session, an applicant, a staff session that did not come from college sign-in, and an unknown intent", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    const fields = { intent: "log", lead: LEAD, kind: "call" };
    expect((await POST(post(fields, { origin: "https://evil.test", cookie: staffCookie() }))).status).toBe(403);
    expect(location(await POST(post(fields, { origin: "https://app.test" })))).toBe("https://app.test/staff/sign-in");
    expect(location(await POST(post(fields, { origin: "https://app.test", cookie: staffCookie("google", "applicant") })))).toBe("https://app.test/staff/sign-in");
    expect(location(await POST(post(fields, { origin: "https://app.test", cookie: staffCookie("email") })))).toBe("https://app.test/staff/sign-in?error=sso_required");
    expect(location(await POST(post({ intent: "drop_everything" })))).toBe("https://app.test/staff/leads?error=bad_input");
    expect(f.calls).toEqual([]);
  });
});
