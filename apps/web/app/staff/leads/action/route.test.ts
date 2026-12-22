import { verhoeffCheckDigit } from "@newage/core/aadhaar";
import { kmsApi } from "@newage/core/aws";
import { Envelope, LocalKeyProvider } from "@newage/core/crypto";
import { openNote } from "@newage/core/leads";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LEAD_DRAFT_COOKIE, keptDraft } from "../../../../lib/lead-draft";
import { cryptoEnv, ENV, fakeFetch, fakeKms, kmsRefusal, staffCookie, TEST_KEY_ROOT } from "../../../../lib/test-support";
import { POST } from "./route";

vi.mock("@newage/core/aws", async (original) => {
  const real = await original<typeof import("@newage/core/aws")>();
  return { ...real, kmsApi: vi.fn(real.kmsApi) };
});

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

// An Aadhaar number is never kept or sent (blueprint C-4): a form that carries one is sent back before the database is asked or anything is encrypted.
const AADHAAR = (() => {
  const n = "23456789012" + verhoeffCheckDigit("23456789012");
  return `${n.slice(0, 4)} ${n.slice(4, 8)} ${n.slice(8)}`;
})();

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

  // The browser asks the date of birth first and gives the parent link to anyone under 18, so a post for a minor is a stale page or a
  // forged form. Nothing about the person is kept: no request, no cookie, no date in the address.
  it("stores and sends nothing for someone under 18, keeps nothing, and says to enter the date again", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ ...adult, dob: new Date(Date.now() - 17 * 365.25 * 86_400_000).toISOString().slice(0, 10) }));
    expect(location(res)).toBe("https://app.test/staff/leads/new?error=minor");
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(f.calls).toEqual([]);
  });

  it("says the same when the database says minor", async () => {
    const res = await (async () => {
      vi.stubGlobal("fetch", fakeFetch({ create_lead: { json: { created: false, code: "minor" } } }).fetch);
      return POST(post(adult));
    })();
    expect(location(res)).toBe("https://app.test/staff/leads/new?error=minor");
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("checks the form before it calls the database, and keeps the whole draft in a short sealed cookie, never in the address", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ ...adult, dob: "" })))).toBe("https://app.test/staff/leads/new?error=dob_required");
    for (const [over, code] of [[{ first_name: "" }, "name_required"], [{ phone: "12345" }, "bad_phone"], [{ email: "not-an-email" }, "bad_email"], [{ phone: "", email: "" }, "contact_required"]] as const) {
      const typed = { ...adult, ...over };
      const res = await POST(post(typed));
      expect(location(res)).toBe(`https://app.test/staff/leads/new?error=${code}`);
      const set = res.headers.getSetCookie().find((s) => s.startsWith(`${LEAD_DRAFT_COOKIE}=`)) ?? "";
      expect(set).toMatch(/HttpOnly/i);
      expect(set).toMatch(/Path=\/staff\/leads\/new/);
      expect(set).toMatch(/Max-Age=300/);
      // Sealed: none of what was typed is readable in the cookie.
      for (const word of ["2001", "Asha", "Rao", "9876", "example.com"]) expect(set).not.toContain(word);
      const kept = keptDraft(/=([^;]*)/.exec(set)?.[1], ENV.SESSION_SECRET ?? "");
      expect(kept).toEqual({ dob: "2001-02-03", first_name: typed.first_name, last_name: "Rao", phone: typed.phone, email: typed.email, state: "", city: "", programme: PROG, source: "walk-in", assign: true });
    }
    expect(f.calls).toEqual([]);
  });

  it("keeps the draft when the database refuses it too, and says the refusal", async () => {
    vi.stubGlobal("fetch", fakeFetch({ create_lead: { json: { created: false, code: "not_permitted" } } }).fetch);
    const res = await POST(post({ ...adult, state: "Kerala", city: "Kochi", assign: "" }));
    expect(location(res)).toBe("https://app.test/staff/leads/new?error=not_permitted");
    const set = res.headers.getSetCookie().find((s) => s.startsWith(`${LEAD_DRAFT_COOKIE}=`)) ?? "";
    expect(keptDraft(/=([^;]*)/.exec(set)?.[1], ENV.SESSION_SECRET ?? "")).toMatchObject({ first_name: "Asha", state: "Kerala", city: "Kochi", assign: false });
  });

  it("opens no draft for a cookie made for another purpose or a different secret", async () => {
    const res = await POST(post({ ...adult, first_name: "" }));
    const sealed = /=([^;]*)/.exec(res.headers.getSetCookie().find((s) => s.startsWith(`${LEAD_DRAFT_COOKIE}=`)) ?? "")?.[1];
    expect(keptDraft(sealed, "another-secret-another-secret-another!")).toBeNull();
    expect(keptDraft(undefined, ENV.SESSION_SECRET ?? "")).toBeNull();
  });

  it("says so when the server has no contact key, and sends nothing", async () => {
    vi.stubEnv("BLIND_INDEX_KEY_WRAPPED", "");
    vi.stubEnv("APP_ENV", "production");
    vi.stubEnv("AWS_REGION", "");
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post(adult)))).toBe("https://app.test/staff/leads/new?error=crypto");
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

  it("saves details without touching the programmes the form did not change, and with the list the person ticked when it did", async () => {
    const f = fakeFetch({ update_lead: { json: { updated: true } } });
    vi.stubGlobal("fetch", f.fetch);
    const same = { intent: "details", lead: LEAD, first_name: "Asha", last_name: "Rao", state: "", city: "", source: "call" };
    // two programmes of interest, both still ticked: the list is not sent, so nothing can drop one
    await POST(post({ ...same, had: [PROG, OTHER], programme: [OTHER, PROG] }));
    expect(body(f.calls, 0)).toEqual({ p_id: LEAD, p_fields: { first_name: "Asha", last_name: "Rao", state: "", city: "", source: "call" } });
    // one unticked
    await POST(post({ ...same, had: [PROG, OTHER], programme: [PROG] }));
    expect((body(f.calls, 1).p_fields as Record<string, unknown>).programme_ids).toEqual([PROG]);
    // one added
    await POST(post({ ...same, had: [PROG], programme: [PROG, OTHER] }));
    expect((body(f.calls, 2).p_fields as Record<string, unknown>).programme_ids).toEqual([PROG, OTHER]);
    // all unticked is a real change to nothing
    await POST(post({ ...same, had: [PROG], programme: [] }));
    expect((body(f.calls, 3).p_fields as Record<string, unknown>).programme_ids).toEqual([]);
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

// R1-M10: queue one templated message. The values are encrypted with the lead's id bound in, and the refusal codes the database
// returns (no consent for this number, a minor's profile) reach the person as sentences.
describe("send a message", () => {
  const TPL = "77777777-7777-4777-8777-777777777777";
  const templates = { json: [{ id: TPL, variable_count: 2 }] };
  const sendFields = { intent: "send", lead: LEAD, template: TPL, v1: "Asha", v2: "Friday" };
  // Sending is switched on in these (the local provider, in test): the next test is the one where it is not.
  beforeEach(() => {
    vi.stubEnv("MESSAGING_PROVIDER", "local");
    vi.stubEnv("APP_ENV", "test");
  });

  it("refuses at once, asking nothing of the database, when sending is not switched on", async () => {
    for (const env of [{ MESSAGING_PROVIDER: "" }, { MESSAGING_PROVIDER: "none" }, { MESSAGING_PROVIDER: "local", APP_ENV: "production" }, { MESSAGING_PROVIDER: "twilio" }]) {
      for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
      const f = fakeFetch({ list_templates: templates, queue_message: { json: { queued: true } } });
      vi.stubGlobal("fetch", f.fetch);
      expect(location(await POST(post(sendFields)))).toBe(`https://app.test/staff/leads/${LEAD}?error=sending_off`);
      expect(f.calls).toEqual([]);
      vi.stubEnv("MESSAGING_PROVIDER", "local");
      vi.stubEnv("APP_ENV", "test");
    }
  });

  it("sends the values as ciphertext bound to the lead, with the count, and says it is queued", async () => {
    const f = fakeFetch({ list_templates: templates, queue_message: { json: { queued: true, id: OTHER } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post(sendFields));
    expect(location(res)).toBe(`https://app.test/staff/leads/${LEAD}?done=queued`);
    const sent = body(f.calls, 1);
    expect(f.calls[1]?.url).toBe("https://sb.test/rest/v1/rpc/queue_message");
    expect(sent).toMatchObject({ p_lead_id: LEAD, p_template_id: TPL, p_var_count: 2 });
    expect(String(sent.p_vars_enc)).toMatch(/^\\x[0-9a-f]+$/);
    expect(f.calls[1]?.body).not.toContain("Asha");
    const bytes = Buffer.from(String(sent.p_vars_enc).slice(2), "hex");
    expect(JSON.parse(await opener.decrypt(bytes, { field: "message_vars", subjectId: LEAD }))).toEqual(["Asha", "Friday"]);
    await expect(opener.decrypt(bytes, { field: "message_vars", subjectId: OTHER })).rejects.toThrow();
  });

  it("sends a template with no values with no ciphertext", async () => {
    const f = fakeFetch({ list_templates: { json: [{ id: TPL, variable_count: 0 }] }, queue_message: { json: { queued: true } } });
    vi.stubGlobal("fetch", f.fetch);
    await POST(post({ intent: "send", lead: LEAD, template: TPL }));
    expect(body(f.calls, 1)).toMatchObject({ p_vars_enc: null, p_var_count: 0 });
  });

  it("refuses a missing, over long or multi-line value before the database is asked, and a template that is not on the list", async () => {
    const f = fakeFetch({ list_templates: templates });
    vi.stubGlobal("fetch", f.fetch);
    for (const bad of [{ v2: "" }, { v1: "x".repeat(201) }, { v1: "two\nlines" }]) {
      expect(location(await POST(post({ ...sendFields, ...bad })))).toBe(`https://app.test/staff/leads/${LEAD}?error=bad_variables`);
    }
    expect(location(await POST(post({ ...sendFields, template: OWNER })))).toBe(`https://app.test/staff/leads/${LEAD}?error=template_unavailable`);
    expect(location(await POST(post({ ...sendFields, template: "junk" })))).toBe(`https://app.test/staff/leads/${LEAD}?error=bad_input`);
    expect(f.calls.every((c) => c.url.endsWith("list_templates"))).toBe(true);
  });

  it("turns the database's refusals into codes the page has sentences for", async () => {
    for (const code of ["no_opt_in", "no_opt_in_for_number", "withdrawn", "minor_marketing", "template_unregistered", "no_access", "mfa_required"]) {
      vi.stubGlobal("fetch", fakeFetch({ list_templates: templates, queue_message: { json: { queued: false, code } } }).fetch);
      expect(location(await POST(post(sendFields)))).toBe(`https://app.test/staff/leads/${LEAD}?error=${code}`);
    }
  });

  it("is refused for a person who did not come from college sign-in, and sends nothing", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post(sendFields, { origin: "https://app.test", cookie: staffCookie("email") }));
    expect(location(res)).toContain("/staff/sign-in");
    expect(f.calls).toEqual([]);
  });
});

describe("an Aadhaar number typed into a form", () => {
  const TPL = "77777777-7777-4777-8777-777777777777";
  it("is refused in a new lead's name, city or source, before the contact is protected or anything is sent", async () => {
    const f = fakeFetch({ create_lead: { json: { created: true } } });
    vi.stubGlobal("fetch", f.fetch);
    const adult = { intent: "create", dob: "2001-02-03", first_name: "Asha", last_name: "Rao", phone: "98765 43210", email: "", programme: PROG, source: "walk-in", assign: "1" };
    const overs: Record<string, string>[] = [{ first_name: AADHAAR }, { last_name: `Rao ${AADHAAR}` }, { city: AADHAAR }, { source: AADHAAR }];
    for (const over of overs) {
      expect(location(await POST(post({ ...adult, ...over })))).toBe("https://app.test/staff/leads/new?error=has_aadhaar");
    }
    expect(f.calls).toEqual([]);
  });

  it("is refused when a lead's details are changed: the name, the state, the city and the source, with nothing sent to the database", async () => {
    const f = fakeFetch({ update_lead: { json: { updated: true } } });
    vi.stubGlobal("fetch", f.fetch);
    const base = { intent: "details", lead: LEAD, first_name: "Asha", last_name: "Rao", state: "Kerala", city: "Kochi", source: "call" };
    const overs: Record<string, string>[] = [{ first_name: AADHAAR }, { last_name: `Rao ${AADHAAR}` }, { state: AADHAAR }, { city: AADHAAR }, { source: AADHAAR }];
    for (const over of overs) {
      expect(location(await POST(post({ ...base, ...over }))), JSON.stringify(over)).toBe(`https://app.test/staff/leads/${LEAD}?error=has_aadhaar`);
    }
    expect(f.calls.filter((c) => /update_lead/.test(c.url))).toEqual([]);
  });

  it("is refused in a logged note, a follow-up note and a template value, with nothing sent to the database", async () => {
    vi.stubEnv("MESSAGING_PROVIDER", "local");
    vi.stubEnv("APP_ENV", "test");
    const f = fakeFetch({ log_interaction: { json: { logged: true } }, schedule_follow_up: { json: { scheduled: true } }, list_templates: { json: [{ id: TPL, variable_count: 1 }] }, queue_message: { json: { queued: true } } });
    vi.stubGlobal("fetch", f.fetch);
    const here = `https://app.test/staff/leads/${LEAD}`;
    expect(location(await POST(post({ intent: "log", lead: LEAD, kind: "note", note: `aadhaar ${AADHAAR}` })))).toBe(`${here}?error=has_aadhaar`);
    expect(location(await POST(post({ intent: "schedule", lead: LEAD, when: "2027-01-12T10:00", note: `aadhaar ${AADHAAR}` })))).toBe(`${here}?error=has_aadhaar`);
    expect(location(await POST(post({ intent: "send", lead: LEAD, template: TPL, v1: AADHAAR })))).toBe(`${here}?error=has_aadhaar`);
    expect(f.calls.filter((c) => /log_interaction|schedule_follow_up|queue_message/.test(c.url))).toEqual([]);
  });
});

// KMS refuses or is out. It can say so while the blind index key is unwrapped, or later, when that is cached and a data key is made.
describe("a KMS failure in staging or production", () => {
  const adult = { intent: "create", dob: "2001-02-03", first_name: "Asha", last_name: "Rao", phone: "98765 43210", email: "", programme: PROG, source: "walk-in", assign: "1" };

  const broken = async (call: "generateDataKey" | "decrypt") => {
    const kms = fakeKms();
    vi.mocked(kmsApi).mockResolvedValueOnce({ ...kms.api, [call]: async () => Promise.reject(kmsRefusal()) });
    vi.stubEnv("APP_ENV", "staging");
    vi.stubEnv("BLIND_INDEX_KEY_WRAPPED", await kms.wrappedFor("stjohns"));
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  };
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(["decrypt", "generateDataKey"] as const)("Add lead answers with the crypto notice and keeps the draft when %s fails", async (call) => {
    await broken(call);
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post(adult));
    expect(location(res)).toBe("https://app.test/staff/leads/new?error=crypto");
    const set = res.headers.getSetCookie().find((s) => s.startsWith(`${LEAD_DRAFT_COOKIE}=`)) ?? "";
    expect(keptDraft(/=([^;]*)/.exec(set)?.[1], ENV.SESSION_SECRET ?? "")).toMatchObject({ first_name: "Asha", phone: "98765 43210" });
    expect(f.calls).toEqual([]);
  });

  it.each(["decrypt", "generateDataKey"] as const)("the contact edit answers with the crypto notice when %s fails", async (call) => {
    await broken(call);
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "contact", lead: LEAD, phone: "98765 43210" })))).toBe(`https://app.test/staff/leads/${LEAD}?error=crypto`);
    expect(f.calls).toEqual([]);
  });
});
