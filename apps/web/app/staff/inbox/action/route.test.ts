import { verhoeffCheckDigit } from "@newage/core/aadhaar";
import { Envelope, LocalKeyProvider } from "@newage/core/crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cryptoEnv, ENV, fakeFetch, staffCookie, TEST_KEY_ROOT } from "../../../../lib/test-support";
import { POST } from "./route";

const CONV = "33333333-3333-4333-8333-333333333333";
const LEAD = "44444444-4444-4444-8444-444444444444";
const OTHER = "55555555-5555-4555-8555-555555555555";
const TPL = "77777777-7777-4777-8777-777777777777";
const post = (fields: Record<string, string>, headers: Record<string, string> = { origin: "https://app.test", cookie: staffCookie() }) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  return new NextRequest("https://app.test/staff/inbox/action", { method: "POST", body: form, headers });
};
const body = (calls: { body: string }[], i = 0): Record<string, unknown> => JSON.parse(calls[i]?.body ?? "{}");
const location = (r: Response) => r.headers.get("location");
const HERE = `https://app.test/staff/inbox/${CONV}`;

beforeEach(async () => {
  for (const [k, v] of Object.entries({ ...ENV, ...(await cryptoEnv()), MESSAGING_PROVIDER: "local", APP_ENV: "test" })) vi.stubEnv(k, v);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const opener = new Envelope(new LocalKeyProvider(TEST_KEY_ROOT), "stjohns");

// An Aadhaar number is never kept or sent (blueprint C-4): a form that carries one is sent back before the database is asked or anything is encrypted.
const AADHAAR = (() => {
  const n = "23456789012" + verhoeffCheckDigit("23456789012");
  return `${n.slice(0, 4)} ${n.slice(4, 8)} ${n.slice(8)}`;
})();

describe("pick the profile", () => {
  it("sends the pick, for new messages only or for the earlier ones too, and says which", async () => {
    const f = fakeFetch({ pick_conversation_profile: { json: { picked: true, lead_id: LEAD } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "pick", conversation: CONV, lead: LEAD })))).toBe(`${HERE}?done=picked`);
    expect(body(f.calls, 0)).toEqual({ p_conversation_id: CONV, p_lead_id: LEAD, p_move_earlier: false });
    expect(location(await POST(post({ intent: "pick", conversation: CONV, lead: LEAD, move: "1" })))).toBe(`${HERE}?done=picked_all`);
    expect(body(f.calls, 1)).toMatchObject({ p_move_earlier: true });
  });
  it("turns a refusal into a code and wants a profile", async () => {
    vi.stubGlobal("fetch", fakeFetch({ pick_conversation_profile: { json: { picked: false, code: "bad_profile" } } }).fetch);
    expect(location(await POST(post({ intent: "pick", conversation: CONV, lead: LEAD })))).toBe(`${HERE}?error=bad_profile`);
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "pick", conversation: CONV })))).toBe(`${HERE}?error=bad_input`);
    expect(f.calls).toEqual([]);
  });
});

describe("assign", () => {
  it("gives the thread to a person, or to nobody", async () => {
    const f = fakeFetch({ assign_conversation: { json: { assigned: true } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "assign", conversation: CONV, staff: OTHER })))).toBe(`${HERE}?done=assigned`);
    expect(body(f.calls, 0)).toEqual({ p_conversation_id: CONV, p_staff_id: OTHER });
    expect(location(await POST(post({ intent: "assign", conversation: CONV, staff: "" })))).toBe(`${HERE}?done=unassigned`);
    expect(body(f.calls, 1)).toEqual({ p_conversation_id: CONV, p_staff_id: null });
  });
  it("shows the database's refusal", async () => {
    vi.stubGlobal("fetch", fakeFetch({ assign_conversation: { json: { assigned: false, code: "bad_assignee" } } }).fetch);
    expect(location(await POST(post({ intent: "assign", conversation: CONV, staff: OTHER })))).toBe(`${HERE}?error=bad_assignee`);
  });
});

describe("reply", () => {
  it("sends the text as ciphertext bound to the conversation, never the words", async () => {
    const f = fakeFetch({ queue_reply: { json: { queued: true, id: OTHER } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "reply", conversation: CONV, text: "  नमस्ते, फ़ीस 45000 है  " })))).toBe(`${HERE}?done=reply`);
    const sent = body(f.calls, 0);
    expect(sent.p_conversation_id).toBe(CONV);
    expect(String(sent.p_text_enc)).toMatch(/^\\x[0-9a-f]+$/);
    expect(f.calls[0]?.body).not.toContain("45000");
    const bytes = Buffer.from(String(sent.p_text_enc).slice(2), "hex");
    expect(await opener.decrypt(bytes, { field: "message_text", subjectId: CONV })).toBe("नमस्ते, फ़ीस 45000 है");
    await expect(opener.decrypt(bytes, { field: "message_text", subjectId: OTHER })).rejects.toThrow();
  });
  it("turns the database's refusals into codes (a closed window, no profile picked, an SMS thread)", async () => {
    for (const code of ["window_closed", "pick_profile", "text_not_allowed", "no_access", "mfa_required", "no_profile", "profile_not_yours"]) {
      vi.stubGlobal("fetch", fakeFetch({ queue_reply: { json: { queued: false, code } } }).fetch);
      expect(location(await POST(post({ intent: "reply", conversation: CONV, text: "hello" })))).toBe(`${HERE}?error=${code}`);
    }
  });
  it("refuses an empty or over long text, and sending being off, before the database is asked", async () => {
    const f = fakeFetch({ queue_reply: { json: { queued: true } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "reply", conversation: CONV, text: "   " })))).toBe(`${HERE}?error=empty`);
    expect(location(await POST(post({ intent: "reply", conversation: CONV, text: "x".repeat(1001) })))).toBe(`${HERE}?error=bad_input`);
    vi.stubEnv("MESSAGING_PROVIDER", "");
    expect(location(await POST(post({ intent: "reply", conversation: CONV, text: "hello" })))).toBe(`${HERE}?error=sending_off`);
    expect(f.calls).toEqual([]);
  });
});

describe("template reply", () => {
  const templates = { json: [{ id: TPL, variable_count: 2 }] };
  const fields = { intent: "template", conversation: CONV, template: TPL, v1: "Asha", v2: "Friday" };
  it("sends the values as ciphertext bound to the conversation, with the count", async () => {
    const f = fakeFetch({ list_templates: templates, queue_reply_template: { json: { queued: true } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post(fields)))).toBe(`${HERE}?done=template`);
    const sent = body(f.calls, 1);
    expect(f.calls[1]?.url).toBe("https://sb.test/rest/v1/rpc/queue_reply_template");
    expect(sent).toMatchObject({ p_conversation_id: CONV, p_template_id: TPL, p_var_count: 2 });
    const bytes = Buffer.from(String(sent.p_vars_enc).slice(2), "hex");
    expect(JSON.parse(await opener.decrypt(bytes, { field: "message_vars", subjectId: CONV }))).toEqual(["Asha", "Friday"]);
  });
  it("sends no ciphertext for a template with no values", async () => {
    const f = fakeFetch({ list_templates: { json: [{ id: TPL, variable_count: 0 }] }, queue_reply_template: { json: { queued: true } } });
    vi.stubGlobal("fetch", f.fetch);
    await POST(post({ intent: "template", conversation: CONV, template: TPL }));
    expect(body(f.calls, 1)).toMatchObject({ p_vars_enc: null, p_var_count: 0 });
  });
  it("refuses missing values and a template that is not on the list, and turns refusals into codes", async () => {
    const f = fakeFetch({ list_templates: templates });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ ...fields, v2: "" })))).toBe(`${HERE}?error=bad_variables`);
    expect(location(await POST(post({ ...fields, template: OTHER })))).toBe(`${HERE}?error=template_unavailable`);
    expect(location(await POST(post({ ...fields, template: "junk" })))).toBe(`${HERE}?error=bad_input`);
    for (const code of ["marketing_to_conversation", "template_unregistered", "channel_mismatch", "pick_profile", "no_access"]) {
      vi.stubGlobal("fetch", fakeFetch({ list_templates: templates, queue_reply_template: { json: { queued: false, code } } }).fetch);
      expect(location(await POST(post(fields)))).toBe(`${HERE}?error=${code}`);
    }
  });
});

describe("follow up", () => {
  const thread = (effective: string | null) => ({ json: { now: "2027-03-01T10:00:00Z", conversation: { id: CONV, effective_lead_id: effective }, candidates: [], messages: [], pending: [] } });
  it("schedules it on the profile the thread is about, with the note sealed to that profile", async () => {
    const f = fakeFetch({ conversation_thread: thread(LEAD), schedule_follow_up: { json: { scheduled: true } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "follow", conversation: CONV, when: "2026-12-22T10:00", note: "Call about hostel" })))).toBe(`${HERE}?done=follow`);
    const sent = body(f.calls, 1);
    expect(sent).toMatchObject({ p_lead_id: LEAD, p_due_at: "2026-12-22T04:30:00.000Z" });
    const bytes = Buffer.from(String(sent.p_note_enc).slice(2), "hex");
    expect(await opener.decrypt(bytes, { field: "note", subjectId: LEAD })).toBe("Call about hostel");
  });
  it("wants a profile picked first, and a time", async () => {
    vi.stubGlobal("fetch", fakeFetch({ conversation_thread: thread(null), schedule_follow_up: { json: { scheduled: true } } }).fetch);
    expect(location(await POST(post({ intent: "follow", conversation: CONV, when: "2026-12-22T10:00" })))).toBe(`${HERE}?error=pick_profile`);
    vi.stubGlobal("fetch", fakeFetch({ conversation_thread: thread(LEAD) }).fetch);
    expect(location(await POST(post({ intent: "follow", conversation: CONV, when: "soon" })))).toBe(`${HERE}?error=bad_input`);
  });
  it("takes the profile from the database, not from the form", async () => {
    const f = fakeFetch({ conversation_thread: thread(LEAD), schedule_follow_up: { json: { scheduled: true } } });
    vi.stubGlobal("fetch", f.fetch);
    await POST(post({ intent: "follow", conversation: CONV, lead: OTHER, when: "2026-12-22T10:00" }));
    expect(body(f.calls, 1).p_lead_id).toBe(LEAD);
  });
});

describe("every intent", () => {
  it("goes back to the inbox with a code for what it cannot read, and asks the database for nothing", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "reply", conversation: "x", text: "hi" })))).toBe("https://app.test/staff/inbox?error=bad_input");
    expect(location(await POST(post({ intent: "burn", conversation: CONV })))).toBe(`${HERE}?error=bad_input`);
    expect(f.calls).toEqual([]);
  });
  it("is refused for another site and for a person who did not come from college sign-in", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(post({ intent: "pick", conversation: CONV, lead: LEAD }, { origin: "https://evil.test", cookie: staffCookie() }))).status).toBe(403);
    expect(location(await POST(post({ intent: "pick", conversation: CONV, lead: LEAD }, { origin: "https://app.test", cookie: staffCookie("email") })))).toBe("https://app.test/staff/sign-in?error=sso_required");
    expect(f.calls).toEqual([]);
  });
});

describe("an Aadhaar number typed into a form", () => {
  it("is refused in a reply, a template value and a follow-up note, with nothing sent to the database and nothing encrypted", async () => {
    const f = fakeFetch({ queue_reply: { json: { queued: true } }, list_templates: { json: [{ id: TPL, variable_count: 1 }] }, queue_reply_template: { json: { queued: true } }, conversation_thread: { json: { conversation: { effective_lead_id: LEAD } } }, schedule_follow_up: { json: { scheduled: true } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "reply", conversation: CONV, text: `my aadhaar is ${AADHAAR}` })))).toBe(`${HERE}?error=has_aadhaar`);
    expect(location(await POST(post({ intent: "template", conversation: CONV, template: TPL, v1: AADHAAR })))).toBe(`${HERE}?error=has_aadhaar`);
    expect(location(await POST(post({ intent: "follow", conversation: CONV, when: "2027-01-12T10:00", note: `aadhaar ${AADHAAR}` })))).toBe(`${HERE}?error=has_aadhaar`);
    expect(f.calls.filter((c) => /queue_reply|schedule_follow_up/.test(c.url))).toEqual([]);
  });
});
