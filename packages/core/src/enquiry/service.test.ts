import { describe, expect, it } from "vitest";
import { FakeAuthBackend, FakeCaptcha, InMemoryOtpGate } from "../auth/fakes";
import { OtpService } from "../auth/otp-service";
import { BlindIndexer, Envelope } from "../crypto";
import { LocalKeyProvider } from "../crypto/keys";
import { PostgrestEnquiryWriter, PostgrestPublicCatalogue, EnvelopeContactProtector, EnquiryService, validateDraft, type EnquiryDraft } from "./service";
import { FakeContactProtector, InMemoryEnquiryWriter } from "./fakes";

const TODAY = "2026-12-19";
const draft = (over: Partial<EnquiryDraft> = {}): EnquiryDraft => ({
  firstName: "Asha", lastName: "Rao", state: "Telangana", programmeId: "33333333-3333-4333-8333-000000000001", dob: "2000-05-05",
  channel: "sms", contact: "98765 43210", purposes: ["counselling_contact", "marketing_email"], noticeId: "notice-1", source: "web_enquiry", ...over,
});

function setup() {
  const captcha = new FakeCaptcha();
  const auth = new FakeAuthBackend();
  const otp = new OtpService({ captcha, gate: new InMemoryOtpGate(), auth, hashSecret: "test-secret" });
  const writer = new InMemoryEnquiryWriter();
  const protector = new FakeContactProtector();
  const ended: string[] = [];
  const service = new EnquiryService({ otp, writer, protector, endSession: async (t) => void ended.push(t), newId: () => "lead-1", today: () => TODAY });
  return { service, auth, writer, protector, ended };
}
const ctx = { ip: "203.0.113.9", captchaToken: "valid-captcha" };

describe("validateDraft", () => {
  it("passes a good draft", () => expect(validateDraft(draft(), TODAY)).toBeNull());
  it.each([
    ["a blank first name", { firstName: "" }, "invalid_name"],
    ["a name with stray spaces", { firstName: " Asha " }, "invalid_name"],
    ["a name that is too long", { firstName: "A".repeat(101) }, "invalid_name"],
    ["a blank state", { state: "" }, "invalid_state"],
    ["an Aadhaar number in the first name (blueprint C-4)", { firstName: "2345 6789 0124" }, "invalid_name"],
    ["an Aadhaar number in the last name", { lastName: "Rao 234567890124" }, "invalid_name"],
    ["an Aadhaar number in the state", { state: "Kerala 2345-6789-0124" }, "invalid_state"],
    ["a blank contact", { contact: " " }, "invalid_contact"],
    ["no date of birth", { dob: "" }, "not_adult"],
    ["a minor", { dob: "2010-01-01" }, "not_adult"],
    ["turning 18 tomorrow", { dob: "2008-12-20" }, "not_adult"],
    ["a future date", { dob: "2030-01-01" }, "not_adult"],
    ["a minor, even when the name is blank too", { dob: "2010-01-01", firstName: "" }, "not_adult"],
    ["a minor, even when the contact and the purposes are wrong too", { dob: "2010-01-01", contact: "", purposes: [] }, "not_adult"],
    ["an unknown purpose", { purposes: ["counselling_contact", "selling_data"] as never }, "bad_purposes"],
    ["a repeated purpose", { purposes: ["counselling_contact", "counselling_contact"] as never }, "bad_purposes"],
    ["marketing without counselling", { purposes: ["marketing_email"] as never }, "counselling_required"],
    ["no purposes", { purposes: [] }, "counselling_required"],
  ])("refuses %s", (_what, over, reason) => {
    expect(validateDraft(draft(over as Partial<EnquiryDraft>), TODAY)).toBe(reason);
  });
  it("accepts turning 18 today", () => expect(validateDraft(draft({ dob: "2008-12-19" }), TODAY)).toBeNull());
});

describe("start", () => {
  it("sends a code to the normalised number", async () => {
    const s = setup();
    expect(await s.service.start(draft(), ctx)).toEqual({ ok: true });
    expect(s.auth.sent).toEqual([{ channel: "sms", identifier: "+919876543210" }]);
  });
  it("sends nothing for a minor, and says why", async () => {
    const s = setup();
    expect(await s.service.start(draft({ dob: "2012-01-01" }), ctx)).toEqual({ ok: false, reason: "not_adult" });
    expect(s.auth.sent).toEqual([]);
  });
  it("sends nothing without the captcha", async () => {
    const s = setup();
    expect(await s.service.start(draft(), { ip: null })).toEqual({ ok: false, reason: "captcha_required" });
    expect(s.auth.sent).toEqual([]);
  });
  it("gives one answer whether or not the contact already has an account: it never asks the database", async () => {
    const s = setup();
    await s.service.start(draft(), ctx);
    const code = "123456";
    await s.service.complete(draft(), code);
    const again = setup();
    again.writer.rows.push(...s.writer.rows);
    expect(await again.service.start(draft({ firstName: "Someone", contact: "9876543210" }), ctx)).toEqual({ ok: true });
  });
});

describe("complete", () => {
  it("creates the enquiry once the code is right, and hands over the session", async () => {
    const s = setup();
    await s.service.start(draft(), ctx);
    const r = await s.service.complete(draft(), "123456");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.enquiryRef).toBe("NA-27-000001");
      expect(r.session.userId).toBe("user-+919876543210");
    }
    expect(s.writer.rows).toHaveLength(1);
    expect(s.writer.rows[0]?.leadId).toBe("lead-1");
    expect(s.ended).toEqual([]);
  });
  it("protects the contact under the new profile's id", async () => {
    const s = setup();
    await s.service.start(draft(), ctx);
    await s.service.complete(draft(), "123456");
    expect(s.protector.calls).toEqual([{ leadId: "lead-1", contact: { phone: "98765 43210" } }]);
  });
  it("sends the database no phone number and no email address in the clear (real crypto, real adapter, recorded request)", async () => {
    const provider = new LocalKeyProvider(Buffer.alloc(32, 9));
    const bidx = await BlindIndexer.fromWrapped(provider, "test", (await provider.generateDataKey({ college: "test", purpose: "blind-index" })).wrapped);
    const bodies: string[] = [];
    const fetchFn = (async (_u: string, init: RequestInit) => { bodies.push(String(init.body)); return new Response(JSON.stringify({ status: "created", enquiry_ref: "NA-27-000009", lead_id: "lead-1" })); }) as unknown as typeof fetch;
    const otp = new OtpService({ captcha: new FakeCaptcha(), gate: new InMemoryOtpGate(), auth: new FakeAuthBackend(), hashSecret: "test-secret" });
    const service = new EnquiryService({
      otp, writer: new PostgrestEnquiryWriter({ baseUrl: "http://db", serviceKey: "svc", fetch: fetchFn }),
      protector: new EnvelopeContactProtector(new Envelope(provider, "test"), bidx), endSession: async () => undefined, newId: () => "lead-1", today: () => TODAY,
    });
    for (const d of [draft(), draft({ channel: "email", contact: "asha.rao@example.com" })]) {
      await service.start(d, ctx);
      expect((await service.complete(d, "123456")).ok).toBe(true);
    }
    expect(bodies).toHaveLength(2);
    for (const raw of bodies) {
      // the fake identity provider names its user after the number; a real one issues a uuid
      const b = JSON.stringify({ ...JSON.parse(raw), p_user_id: "uuid" });
      expect(b).not.toMatch(/9876543210|98765 43210|asha\.rao|example\.com/);
      expect(b).toContain("p_phone_enc");
    }
    expect(JSON.parse(bodies[0] as string).p_phone_enc).toMatch(/^\\x[0-9a-f]+$/);
    expect(JSON.parse(bodies[1] as string).p_email_enc).toMatch(/^\\x[0-9a-f]+$/);
    expect(JSON.parse(bodies[1] as string).p_phone_bidx).toBeNull();
  });
  it("uses the email when the visitor chose email", async () => {
    const s = setup();
    await s.service.start(draft({ channel: "email", contact: "Asha@Example.com" }), ctx);
    const r = await s.service.complete(draft({ channel: "email", contact: "Asha@Example.com" }), "123456");
    expect(r.ok).toBe(true);
    expect(s.protector.calls[0]?.contact).toEqual({ email: "Asha@Example.com" });
  });
  it("writes nothing for a wrong code", async () => {
    const s = setup();
    await s.service.start(draft(), ctx);
    expect(await s.service.complete(draft(), "000000")).toEqual({ ok: false, reason: "invalid" });
    expect(s.writer.rows).toEqual([]);
    expect(s.protector.calls).toEqual([]);
  });
  it("locks after repeated wrong codes", async () => {
    const s = setup();
    await s.service.start(draft(), ctx);
    let last: unknown;
    for (let i = 0; i < 5; i++) last = await s.service.complete(draft(), "000000");
    expect(last).toMatchObject({ ok: false, reason: "locked" });
    expect(await s.service.complete(draft(), "123456")).toMatchObject({ ok: false, reason: "locked" });
  });
  it("refuses a minor even with the right code, and never reaches the database", async () => {
    const s = setup();
    await s.service.start(draft(), ctx);
    expect(await s.service.complete(draft({ dob: "2012-01-01" }), "123456")).toEqual({ ok: false, reason: "not_adult" });
    expect(s.writer.rows).toEqual([]);
  });
  it("answers taken with no session and ends the one the code opened", async () => {
    const s = setup();
    await s.service.start(draft(), ctx);
    await s.service.complete(draft(), "123456");
    const other = setup();
    other.writer.rows.push(...s.writer.rows);
    await other.service.start(draft({ firstName: "Someone Else" }), ctx);
    const r = await other.service.complete(draft({ firstName: "Someone Else" }), "123456");
    expect(r).toEqual({ ok: false, reason: "taken" });
    expect(other.ended).toEqual(["at-+919876543210"]);
  });
  it.each(["not_adult", "counselling_required", "notice_changed", "programme_unavailable"] as const)("passes the database's %s on and ends the session", async (status) => {
    const s = setup();
    s.writer.outcome = status;
    await s.service.start(draft(), ctx);
    expect(await s.service.complete(draft(), "123456")).toEqual({ ok: false, reason: status });
    expect(s.ended).toHaveLength(1);
  });
  it("ends the session and rethrows when the database call fails", async () => {
    const s = setup();
    s.writer.createAdultEnquiry = async () => { throw new Error("down"); };
    await s.service.start(draft(), ctx);
    await expect(s.service.complete(draft(), "123456")).rejects.toThrow("down");
    expect(s.ended).toHaveLength(1);
  });
});

// The real adapters, against a fetch that records what it was sent.
describe("PostgrestEnquiryWriter", () => {
  const row = { userId: "u1", leadId: "l1", draft: draft(), contact: { phone_bidx: "b", phone_masked: "98xxxxxx10", phone_enc: "\\x0a0b", email_bidx: null, email_masked: null, email_enc: null } };
  const fetchWith = (body: unknown, status = 200) => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchFn = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify(body), { status }); }) as unknown as typeof fetch;
    return { calls, fetchFn };
  };
  it("calls api.svc_adult_enquiry with the service key and the protected values", async () => {
    const f = fetchWith({ status: "created", enquiry_ref: "NA-27-000001", lead_id: "l1" });
    const w = new PostgrestEnquiryWriter({ baseUrl: "http://db", serviceKey: "svc", fetch: f.fetchFn });
    expect(await w.createAdultEnquiry(row)).toEqual({ status: "created", enquiryRef: "NA-27-000001", leadId: "l1" });
    expect(f.calls[0]?.url).toBe("http://db/rest/v1/rpc/svc_adult_enquiry");
    const sent = JSON.parse(String(f.calls[0]?.init.body));
    expect(sent).toMatchObject({ p_user_id: "u1", p_lead_id: "l1", p_first_name: "Asha", p_dob_declared: "2000-05-05", p_source: "web_enquiry", p_phone_enc: "\\x0a0b", p_email_bidx: null });
    expect(sent.p_purposes).toEqual(["counselling_contact", "marketing_email"]);
    expect(JSON.stringify(sent)).not.toContain("98765");
    expect((f.calls[0]?.init.headers as Record<string, string>).Authorization).toBe("Bearer svc");
  });
  it.each(["taken", "not_adult", "counselling_required", "notice_changed", "programme_unavailable"])("maps %s", async (status) => {
    const w = new PostgrestEnquiryWriter({ baseUrl: "http://db", serviceKey: "svc", fetch: fetchWith({ status }).fetchFn });
    expect(await w.createAdultEnquiry(row)).toEqual({ status });
  });
  it("refuses an answer it does not know and a database error", async () => {
    await expect(new PostgrestEnquiryWriter({ baseUrl: "http://db", serviceKey: "svc", fetch: fetchWith({ status: "wat" }).fetchFn }).createAdultEnquiry(row)).rejects.toThrow(/makes no sense/);
    await expect(new PostgrestEnquiryWriter({ baseUrl: "http://db", serviceKey: "svc", fetch: fetchWith({ message: "boom" }, 400).fetchFn }).createAdultEnquiry(row)).rejects.toThrow(/boom/);
  });
});

describe("PostgrestPublicCatalogue", () => {
  it("reads with the anon key and checks the shapes", async () => {
    const seen: string[] = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      seen.push(`${url} ${(init.headers as Record<string, string>).Authorization}`);
      if (url.endsWith("public_intakes")) return new Response(JSON.stringify([{ academic_year: "2027-28", opens_on: null, closes_on: null }]));
      if (url.endsWith("public_notice")) return new Response(JSON.stringify({ id: "n1", version: 1, language: "en", body: { title: "t" } }));
      return new Response(JSON.stringify([]));
    }) as unknown as typeof fetch;
    const c = new PostgrestPublicCatalogue({ baseUrl: "http://db", anonKey: "anon", fetch: fetchFn });
    expect(await c.programmes()).toEqual([]);
    expect((await c.intakes())[0]?.academic_year).toBe("2027-28");
    expect((await c.notice("en"))?.version).toBe(1);
    expect(seen.every((s) => s.endsWith("Bearer anon"))).toBe(true);
  });
  it("returns null when no notice is published", async () => {
    const fetchFn = (async () => new Response("null")) as unknown as typeof fetch;
    expect(await new PostgrestPublicCatalogue({ baseUrl: "http://db", anonKey: "a", fetch: fetchFn }).notice("hi")).toBeNull();
  });
});

describe("EnvelopeContactProtector (the real crypto)", () => {
  it("returns ciphertext as bytea hex, a blind index and a mask, never the number", async () => {
    const provider = new LocalKeyProvider(Buffer.alloc(32, 7));
    const dk = await provider.generateDataKey({ college: "test", purpose: "blind-index" });
    const bidx = await BlindIndexer.fromWrapped(provider, "test", dk.wrapped);
    const p = new EnvelopeContactProtector(new Envelope(provider, "test"), bidx);
    const out = await p.protect("lead-1", { phone: "98765 43210" });
    expect(out.phone_enc).toMatch(/^\\x[0-9a-f]+$/);
    expect(out.phone_masked).toBe("98xxxxxx10");
    expect(out.phone_bidx).toBeTruthy();
    expect(out.email_enc).toBeNull();
    expect(JSON.stringify(out)).not.toContain("9876543210");
    expect(JSON.stringify(out)).not.toContain("98765 43210");
    // the same number, spelled differently, indexes the same: duplicates are found without the value
    expect((await p.protect("lead-2", { phone: "+91 9876543210" })).phone_bidx).toBe(out.phone_bidx);
  });
});
