import { describe, expect, it } from "vitest";
import { FakeAuthBackend, FakeCaptcha, InMemoryOtpGate } from "../auth/fakes";
import { OtpService } from "../auth/otp-service";
import { FakeContactProtector } from "../enquiry/fakes";
import { DigiLockerError, HttpDigiLocker, NotConfiguredDigiLocker } from "./digilocker";
import { FakeDigiLocker } from "./fakes";
import {
  ParentService, PostgrestParentWriter, contactFromClaims, validateChild,
  type BeginOutcome, type ChildDraft, type CreateChildOutcome, type CreateChildRow, type ParentPathState, type ParentWriter, type VerifyOutcome,
} from "./parent";

const TODAY = "2026-12-19";
const child = (over: Partial<ChildDraft> = {}): ChildDraft => ({
  firstName: "Asha", lastName: "Rao", state: "Telangana", programmeId: "33333333-3333-4333-8333-000000000001", dob: "2012-05-05", relation: "parent",
  purposes: ["counselling_contact"], childPhone: null, noticeId: "notice-1", linkRef: "0123456789abcdef", ...over,
});

describe("validateChild", () => {
  it("passes a good form, with and without the child's own number", () => {
    expect(validateChild(child(), TODAY)).toBeNull();
    expect(validateChild(child({ purposes: ["counselling_contact", "contact_child_directly"], childPhone: "98765 43210" }), TODAY)).toBeNull();
  });
  it.each([
    ["a child who is already 18", { dob: "2008-12-19" }, "child_is_adult"],
    ["an adult", { dob: "1990-01-01" }, "child_is_adult"],
    ["a date in the future", { dob: "2030-01-01" }, "invalid_name"],
    ["no date", { dob: "" }, "invalid_name"],
    ["a blank name", { firstName: "" }, "invalid_name"],
    ["a name with stray spaces", { firstName: " Asha " }, "invalid_name"],
    ["a blank state", { state: "" }, "invalid_state"],
    ["an Aadhaar number in the child's first name (blueprint C-4)", { firstName: "2345 6789 0124" }, "invalid_name"],
    ["an Aadhaar number in the child's last name", { lastName: "Rao 234567890124" }, "invalid_name"],
    ["an Aadhaar number in the state", { state: "Telangana 2345-6789-0124" }, "invalid_state"],
    ["an uncle", { relation: "uncle" as never }, "bad_relation"],
    ["marketing, which a parent cannot give for a child", { purposes: ["counselling_contact", "marketing_email"] as never }, "bad_purposes"],
    ["a repeated purpose", { purposes: ["counselling_contact", "counselling_contact"] }, "bad_purposes"],
    ["no counselling contact", { purposes: ["contact_child_directly"], childPhone: "9876543210" }, "counselling_required"],
    ["the consent to contact the child with no number", { purposes: ["counselling_contact", "contact_child_directly"] }, "child_phone"],
    ["a number with no consent to use it", { childPhone: "9876543210" }, "child_phone"],
    ["a number that is not a number", { purposes: ["counselling_contact", "contact_child_directly"], childPhone: "abc" }, "child_phone"],
  ])("refuses %s", (_what, over, reason) => expect(validateChild(child(over as Partial<ChildDraft>), TODAY)).toBe(reason));
  it("looks at the age before anything else, so an adult is never kept whatever else is wrong", () => {
    expect(validateChild(child({ dob: "1990-01-01", firstName: "", purposes: [] }), TODAY)).toBe("child_is_adult");
  });
});

describe("contactFromClaims", () => {
  it("reads an email or a phone from the verified session", () => {
    expect(contactFromClaims({ email: "Parent@Example.com" })).toEqual({ channel: "email", contact: "parent@example.com" });
    expect(contactFromClaims({ phone: "919876543210" })).toEqual({ channel: "sms", contact: "+919876543210" });
    expect(contactFromClaims({ phone: "+919876543210" })).toEqual({ channel: "sms", contact: "+919876543210" });
  });
  it("gives nothing when the session names neither", () => {
    expect(contactFromClaims({})).toBeNull();
    expect(contactFromClaims({ phone: "12" })).toBeNull();
  });
});

describe("the DigiLocker adapters", () => {
  it("the not-configured one is off and refuses everything", async () => {
    const d = new NotConfiguredDigiLocker();
    expect(d.configured).toBe(false);
    expect(() => d.authorizeUrl()).toThrow(DigiLockerError);
    await expect(d.exchange()).rejects.toMatchObject({ code: "not_configured" });
  });
  const http = (res: () => Response | Promise<Response>) => new HttpDigiLocker({ baseUrl: "https://dl.example/", clientId: "client-1", redirectUri: "https://app.example/cb", fetch: (async () => res()) as unknown as typeof fetch });
  it("builds the address the person is sent to", () => {
    const u = new URL(http(() => new Response()).authorizeUrl("st-1"));
    expect(u.origin + u.pathname).toBe("https://dl.example/authorize");
    expect(Object.fromEntries(u.searchParams)).toEqual({ client_id: "client-1", redirect_uri: "https://app.example/cb", state: "st-1" });
  });
  it("turns a good answer into a verified identity", async () => {
    const d = http(() => Response.json({ token_ref: "tok-9", name: "Meera Rao", dob: "1985-02-03" }));
    await expect(d.exchange("code-1")).resolves.toEqual({ tokenRef: "tok-9", name: "Meera Rao", dob: "1985-02-03" });
  });
  it.each([
    ["a refusal", () => new Response("no", { status: 403 }), "declined"],
    ["an outage", () => new Response("no", { status: 502 }), "unavailable"],
    ["a name that is blank", () => Response.json({ token_ref: "t", name: " ", dob: "1985-02-03" }), "bad_response"],
    ["a date that is not a date", () => Response.json({ token_ref: "t", name: "A", dob: "03/02/1985" }), "bad_response"],
    ["no token", () => Response.json({ name: "A", dob: "1985-02-03" }), "bad_response"],
  ])("fails on %s, never passes it", async (_what, res, code) => {
    await expect(http(res).exchange("code-1")).rejects.toMatchObject({ code });
  });
  it("refuses a code with characters no gateway gives, before any call", async () => {
    let called = false;
    const d = new HttpDigiLocker({ baseUrl: "https://dl.example", clientId: "c", redirectUri: "https://a/cb", fetch: (async () => { called = true; return new Response(); }) as unknown as typeof fetch });
    await expect(d.exchange("../../etc")).rejects.toMatchObject({ code: "declined" });
    expect(called).toBe(false);
  });
  it("the fake is a person per code", async () => {
    const f = new FakeDigiLocker({ ok: { tokenRef: "t", name: "Meera Rao", dob: "1985-02-03" }, no: "declined", down: "down" });
    await expect(f.exchange("ok")).resolves.toMatchObject({ name: "Meera Rao" });
    await expect(f.exchange("no")).rejects.toMatchObject({ code: "declined" });
    await expect(f.exchange("down")).rejects.toMatchObject({ code: "unavailable" });
    await expect(f.exchange("unknown")).rejects.toMatchObject({ code: "declined" });
  });
});

class MemoryParentWriter implements ParentWriter {
  state: ParentPathState = { open: true, method: "interim_declaration" };
  links: { ref: string; hint: string | null }[] = [];
  begun: string[] = [];
  verifyCalls: { userId: string; method: string; ref: string | null; name: string }[] = [];
  children: CreateChildRow[] = [];
  beginOutcome: BeginOutcome = { status: "ready", verified: false };
  verifyOutcome: VerifyOutcome = { status: "verified" };
  childOutcome: CreateChildOutcome | null = null;
  async pathState() { return this.state; }
  async notice() { return null; }
  async linkOpen(ref: string, hint: string | null) { this.links.push({ ref, hint }); return "opened" as const; }
  async begin(userId: string) { this.begun.push(userId); return this.beginOutcome; }
  async verify(userId: string, method: "interim_declaration" | "digilocker", ref: string | null, name: string) { this.verifyCalls.push({ userId, method, ref, name }); return this.verifyOutcome; }
  async createChild(row: CreateChildRow): Promise<CreateChildOutcome> {
    if (this.childOutcome) return this.childOutcome;
    this.children.push(row);
    return { status: "created", leadId: row.leadId, enquiryRef: "NA-27-000001" };
  }
}

function setup(digilocker = new FakeDigiLocker({ good: { tokenRef: "tok-1", name: "Meera Rao", dob: "1985-02-03" } })) {
  const auth = new FakeAuthBackend();
  const otp = new OtpService({ captcha: new FakeCaptcha(), gate: new InMemoryOtpGate(), auth, hashSecret: "test-secret" });
  const writer = new MemoryParentWriter();
  const protector = new FakeContactProtector();
  const ended: string[] = [];
  const service = new ParentService({ otp, writer, protector, digilocker, endSession: async (t) => void ended.push(t), newId: () => "lead-1", today: () => TODAY });
  return { service, auth, writer, protector, ended };
}
const ctx = { ip: "203.0.113.9", captchaToken: "valid-captcha" };
const parent = { channel: "sms" as const, contact: "98765 43210", linkRef: "0123456789abcdef", programmeHint: "bsc-physics" };

describe("the notice", () => {
  it("comes from the database as it is, or is null", async () => {
    const s = setup();
    expect(await s.service.notice("en")).toBeNull();
  });
});

describe("the path is closed", () => {
  it("sends no code and writes no link row", async () => {
    const s = setup();
    s.writer.state = { open: false, method: null };
    expect(await s.service.start({ ...parent, ...ctx })).toEqual({ ok: false, reason: "closed" });
    expect(s.auth.sent).toEqual([]);
    expect(s.writer.links).toEqual([]);
    expect(await s.service.method()).toBe("closed");
  });
});

describe("start and complete", () => {
  it("sends a code to the normalised number and writes the link row, which holds a reference and a hint", async () => {
    const s = setup();
    expect(await s.service.start({ ...parent, ...ctx })).toEqual({ ok: true });
    expect(s.auth.sent).toEqual([{ channel: "sms", identifier: "+919876543210" }]);
    expect(s.writer.links).toEqual([{ ref: "0123456789abcdef", hint: "bsc-physics" }]);
  });
  it("writes no link row when the code was not sent", async () => {
    const s = setup();
    expect(await s.service.start({ ...parent, ...ctx, captchaToken: undefined })).toEqual({ ok: false, reason: "captcha_required" });
    expect(s.writer.links).toEqual([]);
  });
  it("makes the parent account only after the right code", async () => {
    const s = setup();
    await s.service.start({ ...parent, ...ctx });
    expect(await s.service.complete({ ...parent, code: "000000" })).toMatchObject({ ok: false, reason: "invalid" });
    expect(s.writer.begun).toEqual([]);
    const ok = await s.service.complete({ ...parent, code: "123456" });
    expect(ok).toMatchObject({ ok: true, verified: false });
    expect(s.writer.begun).toHaveLength(1);
  });
  it("ends the session and hands over nothing when the contact belongs to a staff or applicant account", async () => {
    const s = setup();
    s.writer.beginOutcome = { status: "taken" };
    await s.service.start({ ...parent, ...ctx });
    expect(await s.service.complete({ ...parent, code: "123456" })).toEqual({ ok: false, reason: "taken" });
    expect(s.ended).toHaveLength(1);
  });
});

describe("proving an adult", () => {
  it("offers DigiLocker only when the database allows it and an adapter exists", async () => {
    const s = setup();
    s.writer.state = { open: true, method: "digilocker" };
    expect(await s.service.method()).toBe("digilocker");
    const off = setup(new NotConfiguredDigiLocker() as unknown as FakeDigiLocker);
    off.writer.state = { open: true, method: "digilocker" };
    expect(await off.service.method()).toBe("interim_declaration");
    s.writer.state = { open: true, method: "interim_declaration" };
    expect(await s.service.method()).toBe("interim_declaration");
  });
  it("the declaration refuses a minor and a blank name before calling the database, and passes an adult", async () => {
    const s = setup();
    expect(await s.service.declare("u1", { name: "Meera Rao", dob: "2012-01-01" })).toEqual({ ok: false, reason: "not_adult" });
    expect(await s.service.declare("u1", { name: " ", dob: "1985-02-03" })).toEqual({ ok: false, reason: "invalid" });
    expect(s.writer.verifyCalls).toEqual([]);
    expect(await s.service.declare("u1", { name: " Meera   Rao ", dob: "1985-02-03" })).toEqual({ ok: true });
    expect(s.writer.verifyCalls).toEqual([{ userId: "u1", method: "interim_declaration", ref: null, name: "Meera Rao" }]);
  });
  it("passes on the database's refusals", async () => {
    const s = setup();
    s.writer.verifyOutcome = { status: "closed" };
    expect(await s.service.declare("u1", { name: "Meera Rao", dob: "1985-02-03" })).toEqual({ ok: false, reason: "closed" });
  });
  it("DigiLocker sends the verified name and date, and the token's id, never anything else", async () => {
    const s = setup();
    expect(await s.service.verifyWithDigiLocker("u1", "good")).toEqual({ ok: true });
    expect(s.writer.verifyCalls).toEqual([{ userId: "u1", method: "digilocker", ref: "tok-1", name: "Meera Rao" }]);
  });
  it("a person DigiLocker does not know, or an outage, verifies no one", async () => {
    const s = setup(new FakeDigiLocker({ down: "down" }));
    expect(await s.service.verifyWithDigiLocker("u1", "nobody")).toEqual({ ok: false, reason: "declined" });
    expect(await s.service.verifyWithDigiLocker("u1", "down")).toEqual({ ok: false, reason: "unavailable" });
    expect(s.writer.verifyCalls).toEqual([]);
  });
  it("with no adapter set up the method is simply unavailable", async () => {
    const s = setup(new NotConfiguredDigiLocker() as unknown as FakeDigiLocker);
    expect(await s.service.verifyWithDigiLocker("u1", "x")).toEqual({ ok: false, reason: "method_unavailable" });
  });
});

describe("adding a child", () => {
  const family = { channel: "sms" as const, contact: "+919876543210" };
  it("protects the family contact and the child's number separately, and writes one call", async () => {
    const s = setup();
    const r = await s.service.addChild("u1", family, child({ purposes: ["counselling_contact", "contact_child_directly"], childPhone: "98111 22233" }));
    expect(r).toEqual({ ok: true, leadId: "lead-1", enquiryRef: "NA-27-000001" });
    expect(s.protector.calls.map((c) => c.contact)).toEqual([{ phone: "+919876543210" }, { phone: "+919811122233" }]);
    expect(s.writer.children).toHaveLength(1);
    expect(s.writer.children[0]!.altPhoneEnc).toContain("\\x");
  });
  it("touches no contact and calls no database for a form that fails: nothing about the child exists yet", async () => {
    const s = setup();
    expect(await s.service.addChild("u1", family, child({ dob: "1990-01-01" }))).toEqual({ ok: false, reason: "child_is_adult" });
    expect(await s.service.addChild("u1", family, child({ purposes: [] }))).toEqual({ ok: false, reason: "counselling_required" });
    expect(s.protector.calls).toEqual([]);
    expect(s.writer.children).toEqual([]);
  });
  it("sends no number of the child's when none was consented to", async () => {
    const s = setup();
    await s.service.addChild("u1", family, child());
    expect(s.writer.children[0]!.altPhoneEnc).toBeNull();
    expect(s.protector.calls).toHaveLength(1);
  });
  it.each(["closed", "not_verified", "notice_changed", "programme_unavailable", "too_many"] as const)("passes on the database's %s", async (status) => {
    const s = setup();
    s.writer.childOutcome = { status };
    expect(await s.service.addChild("u1", family, child())).toEqual({ ok: false, reason: status });
  });
  it("says so when the same child was already added", async () => {
    const s = setup();
    s.writer.childOutcome = { status: "already_added", leadId: "x" };
    expect(await s.service.addChild("u1", family, child())).toEqual({ ok: false, reason: "already_added" });
  });
});

describe("PostgrestParentWriter", () => {
  const writer = (answer: unknown, seen: { url?: string; body?: unknown } = {}) =>
    new PostgrestParentWriter({
      baseUrl: "https://db.example", serviceKey: "svc", anonKey: "anon",
      fetch: (async (url: string, init: RequestInit) => { seen.url = url; seen.body = JSON.parse(String(init.body)); return Response.json(answer); }) as unknown as typeof fetch,
    });
  it("sends the function's own argument names", async () => {
    const seen: { url?: string; body?: unknown } = {};
    await writer({ status: "created", lead_id: "l", enquiry_ref: "NA-27-000001" }, seen).createChild({
      userId: "u", leadId: "l", draft: child(), altPhoneEnc: null,
      contact: { phone_bidx: "b", phone_masked: "m", phone_enc: "\\x01", email_bidx: null, email_masked: null, email_enc: null },
    });
    expect(seen.url).toBe("https://db.example/rest/v1/rpc/svc_parent_create_child");
    expect(Object.keys(seen.body as object).sort()).toEqual([
      "p_alt_phone_enc", "p_child_dob", "p_email_bidx", "p_email_enc", "p_email_masked", "p_first_name", "p_last_name", "p_lead_id", "p_link_ref", "p_notice_id", "p_phone_bidx",
      "p_phone_enc", "p_phone_masked", "p_programme_ids", "p_purposes", "p_relation", "p_state", "p_user_id",
    ]);
  });
  it("treats an answer it does not know as an error, not an allowance", async () => {
    await expect(writer({ status: "whatever" }).begin("u")).rejects.toMatchObject({ code: "bad_response" });
    await expect(writer({ open: "yes", method: null }).pathState()).rejects.toMatchObject({ code: "bad_response" });
    await expect(writer(null).verify("u", "interim_declaration", null, "n", "1985-01-01")).rejects.toMatchObject({ code: "bad_response" });
  });
  it("reads the gate", async () => {
    expect(await writer({ open: true, method: "digilocker" }).pathState()).toEqual({ open: true, method: "digilocker" });
  });
});
