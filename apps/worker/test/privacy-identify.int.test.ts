import { randomInt } from "node:crypto";
import { describe, expect, it } from "vitest";
import { maskPhone } from "@newage/core/crypto";
import { EnvelopeContactOpener, PostgrestPrivacyStore, PrivacyIdentifier, type CheckResult, type CodePort, type SendResult } from "@newage/core/privacy";
import { apiUrl, auditRows, createEnquiry, crypto, DIR, DPO, rpc, serviceKey, staffToken, svc } from "./privacy-support";

// R1-M12 acceptance: a privacy request is taken for a person only when they are identified by the enquiry reference AND a one-time code
// sent to a contact that is on that profile. A right pair is accepted. A wrong pair is refused and recorded as access_denied, without
// the reference in the row. The profile lookup, the decryption of the contact and the audit are the real ones (PostgREST, the app's
// own encryption); only the delivery of the code is a fake, because sending a text message is not what is being tested.
const CODE = String(100_000 + randomInt(900_000));

// Remembers where a code was sent, and accepts the right code for that place only.
class FakeCodes implements CodePort {
  sent: { channel: string; identifier: string }[] = [];
  async send(channel: "sms" | "email", identifier: string): Promise<SendResult> {
    this.sent.push({ channel, identifier });
    return { ok: true };
  }
  async check(_channel: "sms" | "email", identifier: string, code: string): Promise<CheckResult> {
    return code === CODE && this.sent.some((s) => s.identifier === identifier) ? { ok: true } : { ok: false, reason: "invalid" };
  }
}

async function desk() {
  const codes = new FakeCodes();
  const { env } = await crypto();
  const identifier = new PrivacyIdentifier({ store: new PostgrestPrivacyStore({ baseUrl: apiUrl, serviceKey }), opener: new EnvelopeContactOpener(env), codes });
  return { codes, identifier };
}

const refused = async (kind: string, code: string) => (await auditRows("access_denied")).filter((r) => r.detail.kind === kind && r.detail.code === code);

describe("identifying a person for a privacy request", () => {
  it("accepts a valid enquiry reference and a code sent to the contact on that profile", async () => {
    const a = await createEnquiry({ firstName: "IdentifyAccepted" });
    const { codes, identifier } = await desk();
    const started = await identifier.start(DPO, a.enquiryRef, "203.0.113.7");
    expect(started).toEqual({ status: "sent", channel: "sms", masked: maskPhone(a.phone) });
    expect(codes.sent).toEqual([{ channel: "sms", identifier: a.phone }]);
    const done = await identifier.finish(DPO, a.enquiryRef, CODE);
    expect(done).toEqual({ status: "identified", leadId: a.leadId });
    // And the request can now be taken, as the evidence of identification is the server's.
    const made = await svc<{ created: boolean; request_id: string }>("svc_create_privacy_request", { p_actor: DPO, p_lead_id: a.leadId, p_kind: "access" });
    expect(made.json.created).toBe(true);
  });

  it("refuses a wrong code and records one access_denied row, without the reference in it", async () => {
    const a = await createEnquiry({ firstName: "IdentifyWrongCode" });
    const { identifier } = await desk();
    await identifier.start(DPO, a.enquiryRef, null);
    const before = (await refused("privacy_identify", "wrong_pair")).length;
    expect(await identifier.finish(DPO, a.enquiryRef, "000000")).toEqual({ status: "refused" });
    const rows = await refused("privacy_identify", "wrong_pair");
    expect(rows.length).toBe(before + 1);
    const mine = rows[0];
    expect(mine?.actor_id).toBeNull();
    expect(mine?.detail).toMatchObject({ kind: "privacy_identify", code: "wrong_pair", by: DPO });
    expect(JSON.stringify(rows)).not.toContain(a.enquiryRef);
    expect(JSON.stringify(rows)).not.toContain(a.phone);
  });

  it("refuses the right code for another profile's reference: the pair must match", async () => {
    const a = await createEnquiry({ firstName: "IdentifyPairA" });
    const b = await createEnquiry({ firstName: "IdentifyPairB" });
    const { identifier } = await desk();
    await identifier.start(DPO, a.enquiryRef, null);
    const before = (await refused("privacy_identify", "wrong_pair")).length;
    expect(await identifier.finish(DPO, b.enquiryRef, CODE)).toEqual({ status: "refused" });
    expect((await refused("privacy_identify", "wrong_pair")).length).toBe(before + 1);
  });

  it("refuses a reference that names no profile, and says so the same way", async () => {
    const { identifier } = await desk();
    const before = (await refused("privacy_identify", "wrong_pair")).length;
    expect(await identifier.start(DPO, "NA-27-999999", null)).toEqual({ status: "unknown" });
    expect(await identifier.finish(DPO, "NA-27-999999", CODE)).toEqual({ status: "refused" });
    expect((await refused("privacy_identify", "wrong_pair")).length).toBe(before + 2);
  });

  it("has no code sent to a person's phone for a session that is not the DPO's, and records the refusal", async () => {
    const a = await createEnquiry({ firstName: "IdentifyNotDpo" });
    const { codes, identifier } = await desk();
    const before = (await refused("privacy_identify", "not_permitted")).length;
    expect(await identifier.start(DIR, a.enquiryRef, null)).toEqual({ status: "not_permitted" });
    expect(codes.sent).toEqual([]);
    expect((await refused("privacy_identify", "not_permitted")).length).toBe(before + 1);
    // The database refuses the contact itself, naming no profile and handing over nothing.
    const asked = await svc<{ profile_found: boolean; phone_enc: string | null; email_enc: string | null; code: string }[]>("svc_privacy_contact", { p_actor: DIR, p_enquiry_ref: a.enquiryRef });
    expect(asked.json[0]).toMatchObject({ profile_found: false, phone_enc: null, email_enc: null, code: "not_permitted" });
  });

  it("does not identify anyone for a person who is not the DPO, even with the right pair", async () => {
    const a = await createEnquiry({ firstName: "IdentifyNotDpoPair" });
    const before = (await refused("privacy_identify", "not_permitted")).length;
    const said = await svc<{ identified: boolean; code?: string }>("svc_privacy_identify", { p_actor: DIR, p_enquiry_ref: a.enquiryRef, p_verified: true });
    expect(said.json).toMatchObject({ identified: false, code: "not_permitted" });
    expect((await refused("privacy_identify", "not_permitted")).length).toBe(before + 1);
    const made = await svc<{ created: boolean; code?: string }>("svc_create_privacy_request", { p_actor: DIR, p_lead_id: a.leadId, p_kind: "access" });
    expect(made.json).toMatchObject({ created: false, code: "not_permitted" });
  });

  it("is not callable with a person's own token: the identification belongs to the server", async () => {
    const a = await createEnquiry({ firstName: "IdentifyToken" });
    const calls: [string, Record<string, unknown>][] = [
      ["svc_privacy_contact", { p_actor: DPO, p_enquiry_ref: a.enquiryRef }],
      ["svc_privacy_identify", { p_actor: DPO, p_enquiry_ref: a.enquiryRef, p_verified: true }],
      ["svc_create_privacy_request", { p_actor: DPO, p_lead_id: a.leadId, p_kind: "access" }],
    ];
    for (const [fn, args] of calls) expect([401, 403], fn).toContain((await rpc(staffToken(DPO), fn, args)).status);
  });
});
