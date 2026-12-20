import { verhoeffCheckDigit } from "@newage/core/aadhaar";
import { Envelope, LocalKeyProvider } from "@newage/core/crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cryptoEnv, ENV, fakeFetch, staffCookie, TEST_KEY_ROOT } from "../../../../lib/test-support";
import { POST } from "./route";

const B = "33333333-3333-4333-8333-333333333333";
const L1 = "44444444-4444-4444-8444-444444444441";
const L2 = "44444444-4444-4444-8444-444444444442";
const post = (fields: Record<string, string | string[]>) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) form.append(k, x);
  return new NextRequest("https://app.test/staff/breach/action", { method: "POST", body: form, headers: { origin: "https://app.test", cookie: staffCookie() } });
};
const body = (calls: { body: string }[], i = 0): Record<string, unknown> => JSON.parse(calls[i]?.body ?? "{}");
const location = (r: Response) => r.headers.get("location");
const query = (r: Response) => Object.fromEntries(new URL(location(r) ?? "").searchParams);
const HERE = `https://app.test/staff/breach/${B}`;
const LIST = "https://app.test/staff/breach";
const opener = new Envelope(new LocalKeyProvider(TEST_KEY_ROOT), "stjohns");

beforeEach(async () => {
  for (const [k, v] of Object.entries({ ...ENV, ...(await cryptoEnv()) })) vi.stubEnv(k, v);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// An Aadhaar number is never kept (blueprint C-4): a form that carries one is sent back before the database is asked.
const AADHAAR = (() => {
  const n = "23456789012" + verhoeffCheckDigit("23456789012");
  return `${n.slice(0, 4)} ${n.slice(4, 8)} ${n.slice(8)}`;
})();
const ITEMS = { en_what_happened: "A mailbox was exposed.", en_consequences: "Your name may be seen.", en_what_we_did: "We closed it.", en_what_to_do: "Ignore unknown callers.", en_contact: "dpo@college.example" };

describe("open a breach", () => {
  const FIELDS = { intent: "open", noticed: "2030-03-13T09:10", nature: "A laptop with an export was lost.", class: ["contact", "names_and_ids"], affected: "120", minors: "14", containment: "Access revoked." };
  it("sends the time as India time, the classes and the counts, and lands on the incident", async () => {
    const f = fakeFetch({ open_breach: { json: { opened: true, id: B, reference: "BR-30-0001" } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ ...FIELDS, drill: "1" })))).toBe(`${HERE}?done=opened`);
    expect(body(f.calls)).toEqual({ p_noticed_at: "2030-03-13T03:40:00.000Z", p_nature: "A laptop with an export was lost.", p_data_classes: ["contact", "names_and_ids"], p_affected: 120, p_minors: 14, p_containment: "Access revoked.", p_drill: true });
  });
  it("is not a drill unless the box is ticked", async () => {
    const f = fakeFetch({ open_breach: { json: { opened: true, id: B } } });
    vi.stubGlobal("fetch", f.fetch);
    await POST(post(FIELDS));
    expect(body(f.calls)).toMatchObject({ p_drill: false });
  });
  it("turns a refusal into a code on the list", async () => {
    vi.stubGlobal("fetch", fakeFetch({ open_breach: { json: { opened: false, code: "not_permitted" } } }).fetch);
    expect(location(await POST(post(FIELDS)))).toBe(`${LIST}?error=not_permitted`);
  });
  it("sends back a time that is not a time, numbers that are not numbers, and an Aadhaar number, asking the database nothing", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ ...FIELDS, noticed: "yesterday" })))).toBe(`${LIST}?error=bad_time`);
    expect(location(await POST(post({ ...FIELDS, affected: "many" })))).toBe(`${LIST}?error=bad_counts`);
    expect(location(await POST(post({ ...FIELDS, nature: `Staff member ${AADHAAR} lost a laptop` })))).toBe(`${LIST}?error=has_aadhaar`);
    expect(location(await POST(post({ ...FIELDS, containment: AADHAAR })))).toBe(`${LIST}?error=has_aadhaar`);
    expect(f.calls).toEqual([]);
  });
});

describe("the five items", () => {
  it("saves English, and Hindi only when it is filled", async () => {
    const f = fakeFetch({ set_breach_notice: { json: { saved: true } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "notice", breach: B, ...ITEMS, en_what_we_did: "We\nclosed it." })))).toBe(`${HERE}?done=notice`);
    expect(body(f.calls, 0)).toEqual({ p_id: B, p_items: { en: { what_happened: "A mailbox was exposed.", consequences: "Your name may be seen.", what_we_did: "We closed it.", what_to_do: "Ignore unknown callers.", contact: "dpo@college.example" } } });
    const hi = { hi_what_happened: "क", hi_consequences: "ख", hi_what_we_did: "ग", hi_what_to_do: "घ", hi_contact: "ङ" };
    await POST(post({ intent: "notice", breach: B, ...ITEMS, ...hi }));
    expect((body(f.calls, 1).p_items as Record<string, unknown>).hi).toEqual({ what_happened: "क", consequences: "ख", what_we_did: "ग", what_to_do: "घ", contact: "ङ" });
  });
  it("refuses an empty item, one too long, one with a control character and one with an Aadhaar number, asking the database nothing", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "notice", breach: B, ...ITEMS, en_contact: "" })))).toBe(`${HERE}?error=empty`);
    expect(location(await POST(post({ intent: "notice", breach: B, ...ITEMS, en_contact: "x".repeat(201) })))).toBe(`${HERE}?error=too_long`);
    expect(location(await POST(post({ intent: "notice", breach: B, ...ITEMS, en_what_we_did: "a\u0001b" })))).toBe(`${HERE}?error=bad_text`);
    expect(location(await POST(post({ intent: "notice", breach: B, ...ITEMS, en_what_to_do: `Quote ${AADHAAR}` })))).toBe(`${HERE}?error=has_aadhaar`);
    expect(location(await POST(post({ intent: "notice", breach: B, ...ITEMS, hi_contact: "ङ" })))).toBe(`${HERE}?error=empty`);
    expect(f.calls).toEqual([]);
  });
  it("returns the database's refusal, for one already told", async () => {
    vi.stubGlobal("fetch", fakeFetch({ set_breach_notice: { json: { saved: false, code: "already_sent" } } }).fetch);
    expect(location(await POST(post({ intent: "notice", breach: B, ...ITEMS })))).toBe(`${HERE}?error=already_sent`);
  });
});

describe("a notice to an office", () => {
  it("records who, when (India time) and how, and uses now when no time is given", async () => {
    const f = fakeFetch({ record_breach_notification: { json: { recorded: true } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "record", breach: B, recipient: "cert_in", when: "2030-03-13T11:00", via: "filing", note: "Portal ref 123" })))).toBe(`${HERE}?done=recorded`);
    expect(body(f.calls)).toEqual({ p_id: B, p_recipient: "cert_in", p_sent_at: "2030-03-13T05:30:00.000Z", p_via: "filing", p_note: "Portal ref 123" });
    await POST(post({ intent: "record", breach: B, recipient: "college", when: "", via: "phone", note: "" }));
    expect(typeof body(f.calls, 1).p_sent_at).toBe("string");
    expect(body(f.calls, 1).p_note).toBeNull();
  });
  it("refuses a note with an Aadhaar number and a time that is not one", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "record", breach: B, recipient: "college", via: "phone", note: AADHAAR })))).toBe(`${HERE}?error=has_aadhaar`);
    expect(location(await POST(post({ intent: "record", breach: B, recipient: "college", via: "phone", when: "soon" })))).toBe(`${HERE}?error=bad_time`);
    expect(f.calls).toEqual([]);
  });
});

describe("the people affected", () => {
  it("splits the references on lines, commas and spaces, and says when it is every live profile", async () => {
    const f = fakeFetch({ add_breach_affected: { json: { added: true, new: 2, already: 0, not_found: 0 } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "add", breach: B, refs: "NA-27-000001\nNA-27-000002, NA-27-000003 \n\n" })))).toBe(`${HERE}?done=added`);
    expect(body(f.calls)).toEqual({ p_id: B, p_refs: ["NA-27-000001", "NA-27-000002", "NA-27-000003"], p_all: false });
    await POST(post({ intent: "add", breach: B, refs: "", all: "1" }));
    expect(body(f.calls, 1)).toEqual({ p_id: B, p_refs: [], p_all: true });
  });

  it("carries the database's refusal of every live profile on a drill back to the page as its own code", async () => {
    vi.stubGlobal("fetch", fakeFetch({ add_breach_affected: { json: { added: false, code: "drill_list_only" } } }).fetch);
    expect(location(await POST(post({ intent: "add", breach: B, refs: "", all: "1" })))).toBe(`${HERE}?error=drill_list_only`);
  });
});

describe("change the incident", () => {
  it("sends only what was filled, and refuses an Aadhaar number in the containment", async () => {
    const f = fakeFetch({ update_breach: { json: { updated: true } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "update", breach: B, status: "contained", affected: "150", minors: "", containment: "" })))).toBe(`${HERE}?done=updated`);
    expect(body(f.calls)).toEqual({ p_id: B, p_fields: { status: "contained", affected_count: 150 } });
    expect(location(await POST(post({ intent: "update", breach: B, containment: AADHAAR })))).toBe(`${HERE}?error=has_aadhaar`);
    expect(f.calls).toHaveLength(1);
  });
});

describe("the bulk notice", () => {
  const detail = (items: unknown) => ({ granted: true, breach: { id: B, notice_items: items } });
  const SET = { en: { what_happened: "A mailbox was exposed.", consequences: "c", what_we_did: "d", what_to_do: "e", contact: "f" }, hi: { what_happened: "क", consequences: "ख", what_we_did: "ग", what_to_do: "घ", contact: "ङ" } };

  it("encrypts the five items for each person, in their language and bound to their profile, and queues them in batches until nobody is left", async () => {
    let batch = 0;
    const f = fakeFetch({
      get_breach: { json: detail(SET) },
      breach_recipients: () => ({ json: { granted: true, recipients: batch++ === 0 ? [{ lead_id: L1, language: "en" }, { lead_id: L2, language: "hi" }] : [] } }),
      queue_breach_notices: { json: { queued: true, told: 2, email: 1, sms: 0, portal_only: 1, no_template: 1, unavailable: 0, not_listed: 0, already: 0 } },
    });
    vi.stubGlobal("fetch", f.fetch);
    const r = await POST(post({ intent: "send", breach: B }));
    expect(location(r)?.startsWith(`${HERE}?`)).toBe(true);
    expect(query(r)).toEqual({ done: "sent", told: "2", email: "1", sms: "0", portal: "1", wait: "1", skipped: "0" });
    const queued = body(f.calls.filter((c) => c.url.includes("queue_breach_notices")), 0) as { p_id: string; p_items: { lead_id: string; language: string; vars_enc: string }[] };
    expect(queued.p_id).toBe(B);
    expect(queued.p_items.map((i) => [i.lead_id, i.language])).toEqual([[L1, "en"], [L2, "hi"]]);
    for (const i of queued.p_items) expect(i.vars_enc).toMatch(/^\\x[0-9a-f]+$/);
    const open = async (i: { lead_id: string; vars_enc: string }) => JSON.parse(await opener.decrypt(Buffer.from(i.vars_enc.slice(2), "hex"), { field: "message_vars", subjectId: i.lead_id })) as string[];
    expect(await open(queued.p_items[0]!)).toEqual(["A mailbox was exposed.", "c", "d", "e", "f"]);
    expect(await open(queued.p_items[1]!)).toEqual(["क", "ख", "ग", "घ", "ङ"]);
    // The values are not readable in the address of the request.
    expect(JSON.stringify(f.calls.map((c) => c.body))).not.toContain("A mailbox");
  });
  it("tells a Hindi reader in English when the incident has English items only", async () => {
    let n = 0;
    const f = fakeFetch({
      get_breach: { json: detail({ en: SET.en }) },
      breach_recipients: () => ({ json: { granted: true, recipients: n++ === 0 ? [{ lead_id: L2, language: "hi" }] : [] } }),
      queue_breach_notices: { json: { queued: true, told: 1, email: 0, sms: 0, portal_only: 1, no_template: 0, unavailable: 0, not_listed: 0, already: 0 } },
    });
    vi.stubGlobal("fetch", f.fetch);
    await POST(post({ intent: "send", breach: B }));
    expect((body(f.calls.filter((c) => c.url.includes("queue_breach_notices"))) as { p_items: { language: string }[] }).p_items[0]?.language).toBe("en");
  });
  it("asks for the five items first, and stops when a batch tells nobody", async () => {
    const none = fakeFetch({ get_breach: { json: detail(null) } });
    vi.stubGlobal("fetch", none.fetch);
    expect(location(await POST(post({ intent: "send", breach: B })))).toBe(`${HERE}?error=no_notice`);
    expect(none.calls).toHaveLength(1);
    const stuck = fakeFetch({
      get_breach: { json: detail(SET) },
      breach_recipients: { json: { granted: true, recipients: [{ lead_id: L1, language: "en" }] } },
      queue_breach_notices: { json: { queued: true, told: 0, email: 0, sms: 0, portal_only: 0, no_template: 0, unavailable: 1, not_listed: 0, already: 0 } },
    });
    vi.stubGlobal("fetch", stuck.fetch);
    expect(query(await POST(post({ intent: "send", breach: B })))).toEqual({ done: "sent", told: "0", email: "0", sms: "0", portal: "0", wait: "0", skipped: "1" });
    expect(stuck.calls.filter((c) => c.url.includes("breach_recipients"))).toHaveLength(1);
  });
  it("returns the database's refusal, and sends nothing when it is not the DPO", async () => {
    vi.stubGlobal("fetch", fakeFetch({ get_breach: { json: { granted: false, code: "not_permitted" } } }).fetch);
    expect(location(await POST(post({ intent: "send", breach: B })))).toBe(`${HERE}?error=not_permitted`);
  });
});

describe("the form itself", () => {
  it("wants an incident id and a known intent", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "notice", breach: "nope", ...ITEMS })))).toBe(`${LIST}?error=bad_input`);
    expect(location(await POST(post({ intent: "dance" })))).toBe(`${LIST}?error=bad_input`);
    expect(f.calls).toEqual([]);
  });
  it("wants a signed-in staff session", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    const form = new FormData();
    form.append("intent", "send");
    const r = await POST(new NextRequest("https://app.test/staff/breach/action", { method: "POST", body: form, headers: { origin: "https://app.test" } }));
    expect(location(r)).toBe("https://app.test/staff/sign-in");
    expect(f.calls).toEqual([]);
  });
});
