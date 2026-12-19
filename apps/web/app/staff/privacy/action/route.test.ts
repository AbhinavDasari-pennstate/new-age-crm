import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cryptoEnv, ENV, fakeFetch, staffCookie } from "../../../../lib/test-support";
import { IDENTIFIED_COOKIE, IDENTIFIED_PURPOSE } from "../../../../lib/privacy-server";
import { sealValue } from "../../../../lib/signed";

const identifier = vi.hoisted(() => ({ start: vi.fn(), finish: vi.fn() }));
vi.mock("../../../../lib/privacy-server", async (orig) => ({ ...(await orig<typeof import("../../../../lib/privacy-server")>()), privacyIdentifier: async () => identifier }));
import { POST } from "./route";

const ACTOR = "11111111-1111-4111-8111-111111111111";
const LEAD = "88888888-8888-4888-8888-888888888881";
const REQ = "99999999-9999-4999-8999-999999999991";
const REF = "NA-26-000123";
const NOW = () => Math.floor(Date.now() / 1000);
const cookie = (extra = "", claims: Record<string, unknown> = { sub: ACTOR }) => `${staffCookie("google", "staff", claims)}${extra}`;
const held = (v: object) => `; ${IDENTIFIED_COOKIE}=${sealValue(v, ENV.SESSION_SECRET ?? "", IDENTIFIED_PURPOSE, NOW() + 600)}`;
const post = (fields: Record<string, string>, headers: Record<string, string> = { origin: "https://app.test", cookie: cookie() }) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return new NextRequest("https://app.test/staff/privacy/action", { method: "POST", body: form, headers });
};
const location = (r: Response) => r.headers.get("location");
const row = (kind: string, extra: object = {}) => ({ id: REQ, kind, lead_id: LEAD, enquiry_ref: REF, status: "open", raised_by: "dpo", received_at: "2026-12-01T00:00:00Z", due_at: "2027-03-01T00:00:00Z", outcome: null, closed_at: null, first_approved_at: null, details_enc: null, response_enc: null, actions_taken: [], ...extra });

beforeEach(async () => {
  for (const [k, v] of Object.entries({ ...ENV, ...(await cryptoEnv()), DPO_NAME: "Dr Rao", DPO_EMAIL: "dpo@college.test" })) vi.stubEnv(k, v);
  identifier.start.mockReset();
  identifier.finish.mockReset();
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("POST /staff/privacy/action: identifying a person", () => {
  it("sends the code and keeps the reference in a sealed cookie, never in the address", async () => {
    identifier.start.mockResolvedValue({ status: "sent", channel: "sms", masked: "+91 98••• ••210" });
    const res = await POST(post({ intent: "identify_start", ref: "na-26-000123" }));
    expect(location(res)).toBe("https://app.test/staff/privacy/new?done=code_sent");
    expect(identifier.start).toHaveBeenCalledWith(ACTOR, REF, null);
    const set = res.headers.get("set-cookie") ?? "";
    expect(set).toContain(`${IDENTIFIED_COOKIE}=`);
    expect(set).not.toContain(REF);
    expect(location(res)).not.toContain("000123");
  });

  it("refuses to send a code to a session that is not at the second factor, and to a reference of the wrong shape", async () => {
    const aal1 = cookie("", { sub: ACTOR, aal: "aal1" });
    expect(location(await POST(post({ intent: "identify_start", ref: REF }, { origin: "https://app.test", cookie: aal1 })))).toBe("https://app.test/staff/privacy/new?error=mfa_required");
    expect(location(await POST(post({ intent: "identify_start", ref: "not a ref" })))).toBe("https://app.test/staff/privacy/new?error=unknown");
    expect(identifier.start).not.toHaveBeenCalled();
  });

  it("says why a code could not be sent", async () => {
    for (const status of ["unknown", "no_contact", "not_permitted"]) {
      identifier.start.mockResolvedValueOnce({ status });
      expect(location(await POST(post({ intent: "identify_start", ref: REF })))).toBe(`https://app.test/staff/privacy/new?error=${status}`);
    }
  });

  it("says how long to wait when the limit or a lockout stops a code, in whole minutes from the seconds it was told", async () => {
    identifier.start.mockResolvedValueOnce({ status: "rate_limited", retryAfterSeconds: 61 });
    expect(location(await POST(post({ intent: "identify_start", ref: REF })))).toBe("https://app.test/staff/privacy/new?wait=2&error=rate_limited");
    identifier.start.mockResolvedValueOnce({ status: "locked", retryAfterSeconds: 900 });
    expect(location(await POST(post({ intent: "identify_start", ref: REF })))).toBe("https://app.test/staff/privacy/new?wait=15&error=locked");
    identifier.finish.mockResolvedValueOnce({ status: "locked", retryAfterSeconds: 5 });
    const code = held({ actor: ACTOR, ref: REF, step: "code", masked: "m" });
    expect(location(await POST(post({ intent: "identify_check", code: "1" }, { origin: "https://app.test", cookie: cookie(code) })))).toBe("https://app.test/staff/privacy/new?wait=1&error=locked");
  });

  it("does not send a code for a session that is not the DPO's: the database's refusal ends it", async () => {
    // The real identifier asks the database, naming who is asking; here the refusal it relays is the whole of the path.
    identifier.start.mockResolvedValueOnce({ status: "not_permitted" });
    const res = await POST(post({ intent: "identify_start", ref: REF }));
    expect(location(res)).toBe("https://app.test/staff/privacy/new?error=not_permitted");
    expect(identifier.start).toHaveBeenCalledWith(ACTOR, REF, null);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("identifies on the right code, and on a wrong one refuses without moving on", async () => {
    identifier.finish.mockResolvedValueOnce({ status: "identified", leadId: LEAD });
    const ok = await POST(post({ intent: "identify_check", code: "123456" }, { origin: "https://app.test", cookie: cookie(held({ actor: ACTOR, ref: REF, step: "code", masked: "+91 98••• ••210" })) }));
    expect(location(ok)).toBe("https://app.test/staff/privacy/new?done=identified");
    expect(identifier.finish).toHaveBeenCalledWith(ACTOR, REF, "123456");
    expect(ok.headers.get("set-cookie")).toContain(IDENTIFIED_COOKIE);

    identifier.finish.mockResolvedValueOnce({ status: "refused" });
    const bad = await POST(post({ intent: "identify_check", code: "000000" }, { origin: "https://app.test", cookie: cookie(held({ actor: ACTOR, ref: REF, step: "code", masked: "m" })) }));
    expect(location(bad)).toBe("https://app.test/staff/privacy/new?error=wrong_code");
    expect(bad.headers.get("set-cookie")).toBeNull();
  });

  it("does not check a code with no cookie, with another staff member's cookie, or past the code step", async () => {
    expect(location(await POST(post({ intent: "identify_check", code: "123456" })))).toBe("https://app.test/staff/privacy/new?error=expired");
    const other = held({ actor: "22222222-2222-4222-8222-222222222222", ref: REF, step: "code", masked: "m" });
    expect(location(await POST(post({ intent: "identify_check", code: "123456" }, { origin: "https://app.test", cookie: cookie(other) })))).toBe("https://app.test/staff/privacy/new?error=expired");
    const done = held({ actor: ACTOR, ref: REF, step: "ok", leadId: LEAD });
    expect(location(await POST(post({ intent: "identify_check", code: "123456" }, { origin: "https://app.test", cookie: cookie(done) })))).toBe("https://app.test/staff/privacy/new?error=expired");
    expect(identifier.finish).not.toHaveBeenCalled();
  });
});

describe("POST /staff/privacy/action: recording and answering", () => {
  it("records the request of the person who was identified, with the text sealed, and clears the proof", async () => {
    const f = fakeFetch({ svc_create_privacy_request: { json: { created: true, request_id: REQ } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ intent: "create_request", kind: "correction", details: "My city is wrong" }, { origin: "https://app.test", cookie: cookie(held({ actor: ACTOR, ref: REF, step: "ok", leadId: LEAD })) }));
    expect(location(res)).toBe(`https://app.test/staff/privacy/${REQ}?done=created`);
    const body = JSON.parse(f.calls[0]?.body ?? "{}");
    expect(body).toMatchObject({ p_actor: ACTOR, p_lead_id: LEAD, p_kind: "correction" });
    expect(body.p_details_enc).toMatch(/^\\x[0-9a-f]+$/);
    expect(JSON.stringify(body)).not.toContain("city is wrong");
    expect(f.calls[0]?.headers.authorization).toBe("Bearer service-key");
    expect(res.headers.get("set-cookie")).toContain(`${IDENTIFIED_COOKIE}=;`);
  });

  it("will not record a request for a person who was not identified, or of a kind that does not exist", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "create_request", kind: "access" })))).toBe("https://app.test/staff/privacy/new?error=expired");
    const code = held({ actor: ACTOR, ref: REF, step: "code", masked: "m" });
    expect(location(await POST(post({ intent: "create_request", kind: "access" }, { origin: "https://app.test", cookie: cookie(code) })))).toBe("https://app.test/staff/privacy/new?error=expired");
    const ok = held({ actor: ACTOR, ref: REF, step: "ok", leadId: LEAD });
    expect(location(await POST(post({ intent: "create_request", kind: "burn" }, { origin: "https://app.test", cookie: cookie(ok) })))).toBe("https://app.test/staff/privacy/new?error=bad_kind");
    expect(f.calls).toEqual([]);
  });

  it("closes a request with the outcome and a reply that carries the DPO's contact, sealed", async () => {
    const f = fakeFetch({ list_privacy_requests: { json: [row("grievance")] }, respond_privacy_request: { json: { responded: true } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "respond", request: REQ, outcome: "resolved", reply: "We have looked into it." })))).toBe(`https://app.test/staff/privacy/${REQ}?done=replied`);
    // The request is looked up by its id, so an old one is found however many newer ones there are.
    expect(JSON.parse(f.calls[0]?.body ?? "{}")).toEqual({ p_status: null, p_limit: 1, p_id: REQ });
    const sent = JSON.parse(f.calls[1]?.body ?? "{}");
    expect(sent).toMatchObject({ p_request_id: REQ, p_outcome: "resolved" });
    expect(sent.p_response_enc).toMatch(/^\\x[0-9a-f]+$/);
    expect(JSON.stringify(sent)).not.toContain("looked into it");
  });

  it("does not offer a correction as a plain reply: only the correction itself closes a request as corrected", async () => {
    const f = fakeFetch({ list_privacy_requests: { json: [row("correction")] } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "respond", request: REQ, outcome: "corrected" })))).toBe(`https://app.test/staff/privacy/${REQ}?error=bad_outcome`);
    expect(f.calls.length).toBe(1);
  });

  it("refuses an outcome that does not fit the kind of request, an overlong reply and a request nobody can see", async () => {
    const f = fakeFetch({ list_privacy_requests: { json: [row("erasure")] } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "respond", request: REQ, outcome: "fulfilled" })))).toBe(`https://app.test/staff/privacy/${REQ}?error=bad_outcome`);
    expect(location(await POST(post({ intent: "respond", request: REQ, outcome: "refused", reply: "x".repeat(4001) })))).toBe(`https://app.test/staff/privacy/${REQ}?error=too_long`);
    vi.stubGlobal("fetch", fakeFetch({ list_privacy_requests: { json: [] } }).fetch);
    expect(location(await POST(post({ intent: "respond", request: REQ, outcome: "refused" })))).toBe("https://app.test/staff/privacy?error=unknown_request");
  });

  it("applies a correction of only the fields filled in", async () => {
    const f = fakeFetch({ list_privacy_requests: { json: [row("correction")] }, apply_correction: { json: { corrected: true } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "correct", request: REQ, city: "Pune", first_name: "", reply: "Done" })))).toBe(`https://app.test/staff/privacy/${REQ}?done=corrected`);
    expect(JSON.parse(f.calls[1]?.body ?? "{}").p_fields).toEqual({ city: "Pune" });
  });

  it("sends an erasure for the second approval, and shows the database's refusal as a code", async () => {
    vi.stubGlobal("fetch", fakeFetch({ list_privacy_requests: { json: [row("erasure")] }, submit_erasure: { json: { submitted: true } } }).fetch);
    expect(location(await POST(post({ intent: "submit_erasure", request: REQ })))).toBe(`https://app.test/staff/privacy/${REQ}?done=submitted`);
    vi.stubGlobal("fetch", fakeFetch({ list_privacy_requests: { json: [row("erasure")] }, submit_erasure: { json: { submitted: false, code: "legal_hold" } } }).fetch);
    expect(location(await POST(post({ intent: "submit_erasure", request: REQ })))).toBe(`https://app.test/staff/privacy/${REQ}?error=legal_hold`);
  });
});

describe("POST /staff/privacy/action: the director, holds and retention", () => {
  it("approves or refuses an erasure as the person signed in, and shows a refusal of the same person", async () => {
    const f = fakeFetch({ decide_erasure: { json: { decided: true } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "decide", request: REQ, decision: "approve" })))).toBe("https://app.test/staff/privacy/approvals?done=approved");
    expect(JSON.parse(f.calls[0]?.body ?? "{}")).toEqual({ p_request_id: REQ, p_approve: true });
    expect(location(await POST(post({ intent: "decide", request: REQ, decision: "refuse" })))).toBe("https://app.test/staff/privacy/approvals?done=returned");
    expect(JSON.parse(f.calls[1]?.body ?? "{}")).toEqual({ p_request_id: REQ, p_approve: false });
    vi.stubGlobal("fetch", fakeFetch({ decide_erasure: { json: { decided: false, code: "same_person" } } }).fetch);
    expect(location(await POST(post({ intent: "decide", request: REQ, decision: "approve" })))).toBe("https://app.test/staff/privacy/approvals?error=same_person");
    expect(location(await POST(post({ intent: "decide", request: REQ, decision: "maybe" })))).toBe("https://app.test/staff/privacy/approvals?error=bad_input");
  });

  it("places and lifts a legal hold", async () => {
    const f = fakeFetch({ set_legal_hold: { json: { set: true } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "hold", request: REQ, lead: LEAD })))).toBe(`https://app.test/staff/privacy/${REQ}?done=hold`);
    expect(location(await POST(post({ intent: "lift", request: REQ, lead: LEAD })))).toBe(`https://app.test/staff/privacy/${REQ}?done=hold_lifted`);
    expect(f.calls.map((c) => JSON.parse(c.body))).toEqual([{ p_lead_id: LEAD, p_hold: true }, { p_lead_id: LEAD, p_hold: false }]);
  });

  it("sets a period, blanks one, and shows the floor's refusal", async () => {
    const f = fakeFetch({ set_retention_period: { json: { saved: true } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ intent: "retention", rule: "non_converted_lead", days: "730" })))).toBe("https://app.test/staff/privacy/retention?done=retention");
    expect(location(await POST(post({ intent: "retention", rule: "non_converted_lead", days: "" })))).toBe("https://app.test/staff/privacy/retention?done=retention");
    expect(f.calls.map((c) => JSON.parse(c.body))).toEqual([{ p_rule_key: "non_converted_lead", p_period_days: 730 }, { p_rule_key: "non_converted_lead", p_period_days: null }]);
    vi.stubGlobal("fetch", fakeFetch({ set_retention_period: { json: { saved: false, code: "below_floor" } } }).fetch);
    expect(location(await POST(post({ intent: "retention", rule: "non_converted_lead", days: "30" })))).toBe("https://app.test/staff/privacy/retention?tried=30&error=below_floor");
    expect(location(await POST(post({ intent: "retention", rule: "non_converted_lead", days: "abc" })))).toBe("https://app.test/staff/privacy/retention?error=bad_input");
    expect(location(await POST(post({ intent: "retention", rule: "x'; --", days: "400" })))).toBe("https://app.test/staff/privacy/retention?error=bad_input");
  });

  it("shows a database error as a short code, and refuses another site and a session that is not college sign-in", async () => {
    vi.stubGlobal("fetch", fakeFetch({ decide_erasure: { status: 403, json: { code: "42501", message: "secret detail" } } }).fetch);
    expect(location(await POST(post({ intent: "decide", request: REQ, decision: "approve" })))).toBe("https://app.test/staff/privacy?error=forbidden");
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect((await POST(post({ intent: "decide", request: REQ, decision: "approve" }, { origin: "https://evil.test", cookie: cookie() }))).status).toBe(403);
    expect(location(await POST(post({ intent: "decide", request: REQ, decision: "approve" }, { origin: "https://app.test", cookie: staffCookie("email") })))).toBe("https://app.test/staff/sign-in?error=sso_required");
    expect(f.calls).toEqual([]);
  });
});
