import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { FakeAuthBackend, FakeCaptcha, InMemoryOtpGate } from "../auth/fakes";
import { OtpService } from "../auth/otp-service";
import { OtpCodePort, PostgrestPrivacyStore, PrivacyIdentifier, type CheckResult, type CodePort, type ContactLookup, type ContactOpener, type IdentifyAnswer, type PrivacyStore, type SendResult } from "./identify";

const LEAD = "77777777-7777-4777-8777-000000000001";
const DPO = "44444444-4444-4444-8444-000000000004";

class Store implements PrivacyStore {
  identified: { actor: string; ref: string; verified: boolean }[] = [];
  asked: { actor: string; ref: string }[] = [];
  constructor(private readonly lookup: (ref: string) => ContactLookup) {}
  async contactOf(actor: string, ref: string): Promise<ContactLookup> {
    this.asked.push({ actor, ref });
    return this.lookup(ref);
  }
  async identify(actor: string, ref: string, verified: boolean): Promise<IdentifyAnswer> {
    this.identified.push({ actor, ref, verified });
    return verified ? { identified: true, leadId: LEAD } : { identified: false, code: "wrong_pair" };
  }
}
// "Decrypts" by reading the text after the first colon, so no real key is needed to test the order of the steps.
const opener: ContactOpener = { open: async (_f, _id, c) => c.slice(c.indexOf(":") + 1) };
class Codes implements CodePort {
  sent: { channel: string; identifier: string }[] = [];
  constructor(private readonly right = "482916", private readonly send_: SendResult = { ok: true }, private readonly lock: CheckResult | null = null) {}
  async send(channel: "sms" | "email", identifier: string): Promise<SendResult> {
    if (this.send_.ok) this.sent.push({ channel, identifier });
    return this.send_;
  }
  async check(_c: "sms" | "email", identifier: string, code: string): Promise<CheckResult> {
    if (this.lock) return this.lock;
    return code === this.right && this.sent.some((s) => s.identifier === identifier) ? { ok: true } : { ok: false, reason: "invalid" };
  }
}
const known = (phone: string | null, email: string | null): ((ref: string) => ContactLookup) => (ref) =>
  ref === "NA-27-000001" ? { found: true, leadId: LEAD, phoneEnc: phone ? `p:${phone}` : null, emailEnc: email ? `e:${email}` : null } : { found: false };

describe("PrivacyIdentifier", () => {
  it("sends the code to the phone on the profile and shows only a mask", async () => {
    const codes = new Codes();
    const d = new PrivacyIdentifier({ store: new Store(known("+919876543210", "a@b.example")), opener, codes });
    const r = await d.start(DPO, "NA-27-000001", "203.0.113.1");
    expect(r).toEqual({ status: "sent", channel: "sms", masked: "98xxxxxx10" });
    expect(codes.sent).toEqual([{ channel: "sms", identifier: "+919876543210" }]);
  });

  it("names who is asking when it looks for the contact, at both steps, so the database can check they are the DPO", async () => {
    const store = new Store(known("+919876543210", null));
    const d = new PrivacyIdentifier({ store, opener, codes: new Codes() });
    await d.start(DPO, "NA-27-000001", null);
    await d.finish(DPO, "NA-27-000001", "482916");
    expect(store.asked).toEqual([{ actor: DPO, ref: "NA-27-000001" }, { actor: DPO, ref: "NA-27-000001" }]);
  });

  it("sends no code when the database says the asker is not the DPO, and does not record a second refusal", async () => {
    const store = new Store(() => ({ found: false, notPermitted: true }));
    const codes = new Codes();
    const d = new PrivacyIdentifier({ store, opener, codes });
    expect(await d.start(DPO, "NA-27-000001", null)).toEqual({ status: "not_permitted" });
    expect(await d.finish(DPO, "NA-27-000001", "482916")).toEqual({ status: "refused" });
    expect(codes.sent).toEqual([]);
    expect(store.identified).toEqual([]);
  });

  it("falls back to the email when the profile has no phone", async () => {
    const codes = new Codes();
    const d = new PrivacyIdentifier({ store: new Store(known(null, "asha@college.example")), opener, codes });
    expect(await d.start(DPO, "NA-27-000001", null)).toEqual({ status: "sent", channel: "email", masked: "a***@c***.example" });
  });

  it("accepts the right code and records the pair as verified", async () => {
    const store = new Store(known("+919876543210", null));
    const d = new PrivacyIdentifier({ store, opener, codes: new Codes() });
    await d.start(DPO, "NA-27-000001", null);
    expect(await d.finish(DPO, "NA-27-000001", " 482916 ")).toEqual({ status: "identified", leadId: LEAD });
    expect(store.identified).toEqual([{ actor: DPO, ref: "NA-27-000001", verified: true }]);
  });

  it("refuses a wrong code and records it as a wrong pair", async () => {
    const store = new Store(known("+919876543210", null));
    const d = new PrivacyIdentifier({ store, opener, codes: new Codes() });
    await d.start(DPO, "NA-27-000001", null);
    expect(await d.finish(DPO, "NA-27-000001", "000000")).toEqual({ status: "refused" });
    expect(store.identified).toEqual([{ actor: DPO, ref: "NA-27-000001", verified: false }]);
  });

  it("refuses the right code when no code was sent to this profile", async () => {
    const store = new Store(known("+919876543210", null));
    const d = new PrivacyIdentifier({ store, opener, codes: new Codes() });
    expect(await d.finish(DPO, "NA-27-000001", "482916")).toEqual({ status: "refused" });
    expect(store.identified[0]?.verified).toBe(false);
  });

  it("answers an unknown reference as unknown, and records the attempt, at both steps", async () => {
    const store = new Store(known("+919876543210", null));
    const codes = new Codes();
    const d = new PrivacyIdentifier({ store, opener, codes });
    expect(await d.start(DPO, "NA-27-999999", null)).toEqual({ status: "unknown" });
    expect(await d.finish(DPO, "NA-27-999999", "482916")).toEqual({ status: "refused" });
    expect(store.identified.map((i) => i.verified)).toEqual([false, false]);
    expect(codes.sent).toEqual([]);
  });

  it("reports a profile with no contact, a limit, and a lockout, and does not record a wrong pair for a lockout", async () => {
    const none = new PrivacyIdentifier({ store: new Store(known(null, null)), opener, codes: new Codes() });
    expect(await none.start(DPO, "NA-27-000001", null)).toEqual({ status: "no_contact" });
    const limited = new PrivacyIdentifier({ store: new Store(known("+919876543210", null)), opener, codes: new Codes("1", { ok: false, reason: "rate_limited", retryAfterSeconds: 30 }) });
    expect(await limited.start(DPO, "NA-27-000001", null)).toEqual({ status: "rate_limited", retryAfterSeconds: 30 });
    const store = new Store(known("+919876543210", null));
    const locked = new PrivacyIdentifier({ store, opener, codes: new Codes("1", { ok: true }, { ok: false, reason: "locked", retryAfterSeconds: 900 }) });
    expect(await locked.finish(DPO, "NA-27-000001", "1")).toEqual({ status: "locked", retryAfterSeconds: 900 });
    expect(store.identified).toEqual([]);
  });
});

describe("PostgrestPrivacyStore.contactOf", () => {
  const store = (rows: unknown) => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const fetch = (async (url: string, init: { body: string }) => {
      calls.push({ url, body: JSON.parse(init.body) as Record<string, unknown> });
      return new Response(JSON.stringify(rows), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    return { calls, store: new PostgrestPrivacyStore({ baseUrl: "https://db.test", serviceKey: "k", fetch }) };
  };

  it("sends who is asking along with the reference", async () => {
    const s = store([{ profile_found: true, lead_id: LEAD, phone_enc: "\\x01", email_enc: null, code: "ok" }]);
    expect(await s.store.contactOf(DPO, "NA-27-000001")).toEqual({ found: true, leadId: LEAD, phoneEnc: "\\x01", emailEnc: null });
    expect(s.calls[0]?.url).toBe("https://db.test/rest/v1/rpc/svc_privacy_contact");
    expect(s.calls[0]?.body).toEqual({ p_actor: DPO, p_enquiry_ref: "NA-27-000001" });
  });

  it("tells a refusal from a profile that is not there", async () => {
    expect(await store([{ profile_found: false, lead_id: null, phone_enc: null, email_enc: null, code: "not_permitted" }]).store.contactOf(DPO, "NA-27-000001")).toEqual({ found: false, notPermitted: true });
    expect(await store([{ profile_found: false, lead_id: null, phone_enc: null, email_enc: null, code: "unknown" }]).store.contactOf(DPO, "NA-27-000001")).toEqual({ found: false });
  });
});

describe("OtpCodePort", () => {
  const setup = () => {
    let t = Date.parse("2027-01-01T00:00:00Z");
    const gate = new InMemoryOtpGate(() => t);
    const auth = new FakeAuthBackend();
    const ended: string[] = [];
    const otp = new OtpService({ captcha: new FakeCaptcha(), gate, auth, hashSecret: randomBytes(16).toString("hex") });
    return { port: new OtpCodePort(otp, async (tok) => void ended.push(tok)), auth, ended, advance: (ms: number) => void (t += ms) };
  };

  it("sends without a bot check but still under the limits", async () => {
    const s = setup();
    expect(await s.port.send("sms", "9876543210", "203.0.113.1")).toEqual({ ok: true });
    expect(s.auth.sent).toEqual([{ channel: "sms", identifier: "+919876543210" }]);
    const again = await s.port.send("sms", "9876543210", "203.0.113.1");
    expect(again).toMatchObject({ ok: false, reason: "rate_limited" });
    expect(s.auth.sent).toHaveLength(1);
  });

  it("ends the session a right code opens, before the caller can use it, and refuses a wrong one", async () => {
    const s = setup();
    await s.port.send("sms", "9876543210", null);
    expect(await s.port.check("sms", "9876543210", "000000")).toEqual({ ok: false, reason: "invalid" });
    expect(s.ended).toEqual([]);
    expect(await s.port.check("sms", "9876543210", "123456")).toEqual({ ok: true });
    expect(s.ended).toEqual(["at-+919876543210"]);
  });

  it("refuses a value that is not a phone number", async () => {
    expect(await setup().port.send("sms", "hello", null)).toEqual({ ok: false, reason: "invalid_identifier" });
  });
});
