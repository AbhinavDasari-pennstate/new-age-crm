import { ApiError, rpc, type OtpChannel, type OtpService } from "../auth";
import { fromPgBytea, maskEmail, maskPhone, type Envelope } from "../crypto";

// How the DPO's desk knows who is asking (blueprint 7.30, C-1). A privacy request is taken for a person only when they are identified by
// two things: the enquiry reference, and a one-time code sent to a contact that is already on that profile. The DPO types the reference, the
// server sends the code to the contact it holds (the DPO never sees the contact, only a mask), the person reads the code out, the DPO
// types it. A wrong pair is refused and recorded as access_denied without the reference in the row. Everything outside is a port, so the
// tests run with fakes and nothing real is called.

/** `notPermitted`: the database refused because the asker does not hold the DPO's permission (and has recorded it). */
export type ContactLookup = { found: false; notPermitted?: true } | { found: true; leadId: string; phoneEnc: string | null; emailEnc: string | null };
export type IdentifyAnswer = { identified: true; leadId: string } | { identified: false; code: string };

export interface PrivacyStore {
  /** The profile's contact ciphertext (bytea as text), or not found. A restricted or unknown reference both answer "not found". The
   *  database checks that `actor` holds the DPO's permission before it hands any contact over. */
  contactOf(actor: string, ref: string): Promise<ContactLookup>;
  /** Records the outcome. `verified` false is a wrong pair: it is logged as access_denied. */
  identify(actor: string, ref: string, verified: boolean): Promise<IdentifyAnswer>;
}

export interface ContactOpener {
  open(field: "phone" | "email", leadId: string, ciphertext: string): Promise<string>;
}

export type SendResult = { ok: true } | { ok: false; reason: "invalid_identifier" } | { ok: false; reason: "rate_limited" | "locked"; retryAfterSeconds: number };
export type CheckResult = { ok: true } | { ok: false; reason: "invalid" } | { ok: false; reason: "locked"; retryAfterSeconds: number };
export interface CodePort {
  send(channel: OtpChannel, identifier: string, ip: string | null): Promise<SendResult>;
  /** True only for the right code. The session the check opens is ended by the adapter before it answers. */
  check(channel: OtpChannel, identifier: string, code: string): Promise<CheckResult>;
}

export type StartResult =
  | { status: "sent"; channel: OtpChannel; masked: string }
  | { status: "unknown" }
  | { status: "not_permitted" }
  | { status: "no_contact" }
  | { status: "rate_limited" | "locked"; retryAfterSeconds: number }
  | { status: "failed" };
export type FinishResult = { status: "identified"; leadId: string } | { status: "refused" } | { status: "locked"; retryAfterSeconds: number };

export class PrivacyIdentifier {
  constructor(private readonly deps: { store: PrivacyStore; opener: ContactOpener; codes: CodePort }) {}

  /** The contact the code goes to: the phone when there is one, else the email. */
  private async contact(actor: string, ref: string): Promise<{ leadId: string; channel: OtpChannel; value: string } | "unknown" | "not_permitted" | "no_contact"> {
    const found = await this.deps.store.contactOf(actor, ref);
    if (!found.found) return found.notPermitted ? "not_permitted" : "unknown";
    if (found.phoneEnc) return { leadId: found.leadId, channel: "sms", value: await this.deps.opener.open("phone", found.leadId, found.phoneEnc) };
    if (found.emailEnc) return { leadId: found.leadId, channel: "email", value: await this.deps.opener.open("email", found.leadId, found.emailEnc) };
    return "no_contact";
  }

  /** Sends the code. A reference that names no live profile is recorded as a wrong pair, as a wrong code would be. */
  async start(actor: string, ref: string, ip: string | null): Promise<StartResult> {
    const c = await this.contact(actor, ref);
    // A refusal for the asker is already recorded by the database, once; nothing is sent and nothing more is written.
    if (c === "not_permitted") return { status: "not_permitted" };
    if (c === "unknown") {
      await this.deps.store.identify(actor, ref, false);
      return { status: "unknown" };
    }
    if (c === "no_contact") return { status: "no_contact" };
    const sent = await this.deps.codes.send(c.channel, c.value, ip);
    if (sent.ok) return { status: "sent", channel: c.channel, masked: c.channel === "email" ? maskEmail(c.value) : maskPhone(c.value) };
    if (sent.reason === "invalid_identifier") return { status: "failed" };
    return { status: sent.reason, retryAfterSeconds: sent.retryAfterSeconds };
  }

  /** Checks the code the person read out. Right: the profile is identified. Wrong: refused and logged as access_denied. */
  async finish(actor: string, ref: string, code: string): Promise<FinishResult> {
    const c = await this.contact(actor, ref);
    if (c === "not_permitted") return { status: "refused" };
    if (c === "unknown" || c === "no_contact") {
      await this.deps.store.identify(actor, ref, false);
      return { status: "refused" };
    }
    const checked = await this.deps.codes.check(c.channel, c.value, code.trim());
    if (!checked.ok && checked.reason === "locked") return { status: "locked", retryAfterSeconds: checked.retryAfterSeconds };
    const answer = await this.deps.store.identify(actor, ref, checked.ok);
    return answer.identified && checked.ok ? { status: "identified", leadId: answer.leadId } : { status: "refused" };
  }
}

// ---- adapters ---------------------------------------------------------------------------------------------------------------

type Cfg = { baseUrl: string; serviceKey: string; fetch?: typeof fetch };
const call = <T>(cfg: Cfg, name: string, args: Record<string, unknown>): Promise<T> =>
  rpc<T>({ baseUrl: cfg.baseUrl, apiKey: cfg.serviceKey, token: cfg.serviceKey, ...(cfg.fetch ? { fetch: cfg.fetch } : {}) }, name, args);

/** The store behind the service-role functions api.svc_privacy_contact and api.svc_privacy_identify. Anything unexpected is an error. */
export class PostgrestPrivacyStore implements PrivacyStore {
  constructor(private readonly cfg: Cfg) {}

  async contactOf(actor: string, ref: string): Promise<ContactLookup> {
    const rows = await call<{ profile_found?: boolean; lead_id?: string | null; phone_enc?: string | null; email_enc?: string | null; code?: string }[]>(this.cfg, "svc_privacy_contact", { p_actor: actor, p_enquiry_ref: ref });
    const r = Array.isArray(rows) ? rows[0] : undefined;
    if (!r) throw new ApiError("The profile lookup gave an answer that makes no sense", 502, "bad_response");
    if (r.code === "not_permitted") return { found: false, notPermitted: true };
    if (r.profile_found !== true || typeof r.lead_id !== "string") return { found: false };
    return { found: true, leadId: r.lead_id, phoneEnc: r.phone_enc ?? null, emailEnc: r.email_enc ?? null };
  }

  async identify(actor: string, ref: string, verified: boolean): Promise<IdentifyAnswer> {
    const r = await call<{ identified?: boolean; lead_id?: string; code?: string } | null>(this.cfg, "svc_privacy_identify", { p_actor: actor, p_enquiry_ref: ref, p_verified: verified });
    if (r?.identified === true && typeof r.lead_id === "string") return { identified: true, leadId: r.lead_id };
    if (r?.identified === false) return { identified: false, code: String(r.code ?? "refused") };
    throw new ApiError("The identification gave an answer that makes no sense", 502, "bad_response");
  }
}

/** Opens a contact the way the staff reveal does: under the lead's own id, so a ciphertext cut from another profile does not open. */
export class EnvelopeContactOpener implements ContactOpener {
  constructor(private readonly env: Envelope) {}
  open(field: "phone" | "email", leadId: string, ciphertext: string): Promise<string> {
    return this.env.decrypt(fromPgBytea(ciphertext), { field, subjectId: leadId });
  }
}

/** The one-time code over the app's OTP service (the limits and the lockout apply), ending the session the check opens. */
export class OtpCodePort implements CodePort {
  constructor(private readonly otp: OtpService, private readonly endSession: (accessToken: string) => Promise<void>) {}

  async send(channel: OtpChannel, identifier: string, ip: string | null): Promise<SendResult> {
    const r = await this.otp.requestOtpTrusted({ channel, identifier, ip });
    if (r.ok) return { ok: true };
    if (r.reason === "rate_limited" || r.reason === "locked") return { ok: false, reason: r.reason, retryAfterSeconds: r.retryAfterSeconds };
    return { ok: false, reason: "invalid_identifier" };
  }

  async check(channel: OtpChannel, identifier: string, code: string): Promise<CheckResult> {
    const r = await this.otp.verifyOtp({ channel, identifier, code });
    if (r.ok) {
      // The code proved who is on the line, not a right to sign in as them: the session is ended before anything else can use it.
      await this.endSession(r.session.accessToken).catch(() => undefined);
      return { ok: true };
    }
    return r.reason === "locked" ? { ok: false, reason: "locked", retryAfterSeconds: r.retryAfterSeconds } : { ok: false, reason: "invalid" };
  }
}
