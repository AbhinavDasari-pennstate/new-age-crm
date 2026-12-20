import { containsAadhaar } from "../aadhaar";
import { ApiError, rpc, type OtpChannel, type OtpService, type Session } from "../auth";
import { BlindIndexer, Envelope, protectContact } from "../crypto";
import { isAdultOn, isoToday, type IsoDate } from "./age";
import { parseIntakes, parseProgrammes, type Intake, type Programme } from "./catalogue";
import { PURPOSES, type Notice, type Purpose } from "./notices";
import type { Lang } from "./catalogue";

// The adult enquiry (blueprint 7.0 steps 2 to 4) as the web server runs it. Two steps, because the contact is verified
// by a code in between: start() checks the form and sends the code, complete() checks the code and writes everything in
// one database call. Everything outside is behind a port, so the tests (and the e2e run) use fakes and nothing real is called.

export type EnquirySource = "web_enquiry" | "widget";

/** What the person typed, once the form passed. Kept between the two steps in a short-lived encrypted cookie. */
export type EnquiryDraft = {
  firstName: string;
  lastName: string;
  state: string;
  programmeId: string | null;
  dob: IsoDate;
  channel: Extract<OtpChannel, "sms" | "email">;
  contact: string;
  purposes: Purpose[];
  noticeId: string;
  source: EnquirySource;
};

export type DraftProblem = "invalid_name" | "invalid_state" | "invalid_contact" | "not_adult" | "counselling_required" | "bad_purposes";

const clean = (s: unknown, max: number): string => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** The form's text fields as typed, to a draft or the first problem. The contact is checked again by the OTP service. */
export function validateDraft(d: EnquiryDraft, today: IsoDate = isoToday()): DraftProblem | null {
  // The date first: a draft that is not an adult's is refused here, whatever else is wrong, so it is never kept.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.dob) || !isAdultOn(d.dob, today)) return "not_adult";
  if (clean(d.firstName, 100) === "" || clean(d.firstName, 100) !== d.firstName || clean(d.lastName, 100) !== d.lastName) return "invalid_name";
  // An Aadhaar number is never kept, in any field (blueprint C-4): a name or a state that holds one is refused like any other bad word.
  if (containsAadhaar(d.firstName) || containsAadhaar(d.lastName)) return "invalid_name";
  if (clean(d.state, 100) === "" || clean(d.state, 100) !== d.state) return "invalid_state";
  if (containsAadhaar(d.state)) return "invalid_state";
  if (d.contact.trim() === "" || d.contact.length > 254) return "invalid_contact";
  if (!Array.isArray(d.purposes) || d.purposes.some((p) => !(PURPOSES as readonly string[]).includes(p)) || new Set(d.purposes).size !== d.purposes.length) return "bad_purposes";
  if (!d.purposes.includes("counselling_contact")) return "counselling_required";
  return null;
}

// ---- ports -----------------------------------------------------------------------------------------------------------------

/** The columns protectContact produced, in the form the database function takes (bytea as \x hex text). */
export type ProtectedForDb = {
  phone_bidx: string | null; phone_masked: string | null; phone_enc: string | null;
  email_bidx: string | null; email_masked: string | null; email_enc: string | null;
};
export interface ContactProtector {
  protect(leadId: string, contact: { phone?: string; email?: string }): Promise<ProtectedForDb>;
}

export type AdultEnquiryRow = {
  userId: string; leadId: string; draft: EnquiryDraft; contact: ProtectedForDb;
};
export type AdultEnquiryOutcome =
  | { status: "created"; enquiryRef: string; leadId: string }
  | { status: "taken" | "not_adult" | "counselling_required" | "notice_changed" | "programme_unavailable" };
export interface EnquiryWriter {
  createAdultEnquiry(row: AdultEnquiryRow): Promise<AdultEnquiryOutcome>;
}

export interface PublicCatalogue {
  programmes(): Promise<Programme[]>;
  intakes(): Promise<Intake[]>;
  notice(lang: Lang): Promise<Notice | null>;
}

// ---- the service -----------------------------------------------------------------------------------------------------------

export type StartResult =
  | { ok: true }
  | { ok: false; reason: DraftProblem | "invalid_identifier" | "captcha_required" | "captcha_failed" }
  | { ok: false; reason: "rate_limited" | "locked"; retryAfterSeconds: number };

export type CompleteResult =
  | { ok: true; enquiryRef: string; session: Session }
  | { ok: false; reason: "invalid" | "taken" | "notice_changed" | "programme_unavailable" | "not_adult" | "counselling_required" }
  | { ok: false; reason: "locked"; retryAfterSeconds: number };

export class EnquiryService {
  constructor(
    private readonly deps: {
      otp: OtpService;
      writer: EnquiryWriter;
      protector: ContactProtector;
      /** Ends a session this service opened but will not hand to the visitor. */
      endSession: (accessToken: string) => Promise<void>;
      newId?: () => string;
      today?: () => IsoDate;
    },
  ) {}

  /** Check the form, send the code. Answers the same whether or not the contact already has an account. */
  async start(draft: EnquiryDraft, ctx: { ip: string | null; captchaToken?: string | undefined }): Promise<StartResult> {
    const problem = validateDraft(draft, this.deps.today?.());
    if (problem) return { ok: false, reason: problem };
    return this.deps.otp.requestOtp({ channel: draft.channel, identifier: draft.contact, ip: ctx.ip, captchaToken: ctx.captchaToken });
  }

  /** Check the code, then create the account holder, the profile and the consents in one call. */
  async complete(draft: EnquiryDraft, code: string): Promise<CompleteResult> {
    const problem = validateDraft(draft, this.deps.today?.());
    if (problem === "not_adult") return { ok: false, reason: "not_adult" };
    if (problem === "counselling_required") return { ok: false, reason: "counselling_required" };
    if (problem) return { ok: false, reason: "invalid" };
    const verified = await this.deps.otp.verifyOtp({ channel: draft.channel, identifier: draft.contact, code });
    if (!verified.ok) return verified.reason === "locked" ? { ok: false, reason: "locked", retryAfterSeconds: verified.retryAfterSeconds } : { ok: false, reason: "invalid" };
    const leadId = this.deps.newId?.() ?? crypto.randomUUID();
    const contact = await this.deps.protector.protect(leadId, draft.channel === "email" ? { email: draft.contact } : { phone: draft.contact });
    let outcome: AdultEnquiryOutcome;
    try {
      outcome = await this.deps.writer.createAdultEnquiry({ userId: verified.session.userId, leadId, draft, contact });
    } catch (e) {
      await this.deps.endSession(verified.session.accessToken).catch(() => undefined);
      throw e;
    }
    if (outcome.status === "created") return { ok: true, enquiryRef: outcome.enquiryRef, session: verified.session };
    // Not handed over: the code proved control of the contact, not the right to an account that is someone else's.
    await this.deps.endSession(verified.session.accessToken).catch(() => undefined);
    return { ok: false, reason: outcome.status };
  }
}

// ---- adapters --------------------------------------------------------------------------------------------------------------

/** protectContact with the app's keys: the contact leaves this function as ciphertext, a blind index and a mask. */
export class EnvelopeContactProtector implements ContactProtector {
  constructor(private readonly env: Envelope, private readonly bidx: BlindIndexer) {}
  async protect(leadId: string, contact: { phone?: string; email?: string }): Promise<ProtectedForDb> {
    const p = await protectContact(this.env, this.bidx, leadId, contact);
    const hex = (b: Buffer | null): string | null => (b === null ? null : `\\x${b.toString("hex")}`);
    return {
      phone_bidx: p.leads.phone_bidx, phone_masked: p.leads.phone_masked, phone_enc: hex(p.leadContact.phone_enc),
      email_bidx: p.leads.email_bidx, email_masked: p.leads.email_masked, email_enc: hex(p.leadContact.email_enc),
    };
  }
}

type Cfg = { baseUrl: string; fetch?: typeof fetch };

/** api.svc_adult_enquiry, with the service key. Anything the database says that this code does not know is an error. */
export class PostgrestEnquiryWriter implements EnquiryWriter {
  constructor(private readonly cfg: Cfg & { serviceKey: string }) {}
  async createAdultEnquiry(row: AdultEnquiryRow): Promise<AdultEnquiryOutcome> {
    const { draft: d, contact: c } = row;
    const r = await rpc<{ status?: string; enquiry_ref?: string; lead_id?: string } | null>(
      { baseUrl: this.cfg.baseUrl, apiKey: this.cfg.serviceKey, token: this.cfg.serviceKey, ...(this.cfg.fetch ? { fetch: this.cfg.fetch } : {}) },
      "svc_adult_enquiry",
      {
        p_user_id: row.userId, p_lead_id: row.leadId, p_first_name: d.firstName, p_last_name: d.lastName || null, p_state: d.state,
        p_programme_ids: d.programmeId ? [d.programmeId] : [], p_dob_declared: d.dob, p_source: d.source, p_notice_id: d.noticeId, p_purposes: d.purposes,
        p_phone_bidx: c.phone_bidx, p_phone_masked: c.phone_masked, p_phone_enc: c.phone_enc,
        p_email_bidx: c.email_bidx, p_email_masked: c.email_masked, p_email_enc: c.email_enc,
      },
    );
    if (r?.status === "created" && typeof r.enquiry_ref === "string" && typeof r.lead_id === "string") return { status: "created", enquiryRef: r.enquiry_ref, leadId: r.lead_id };
    if (r?.status === "taken" || r?.status === "not_adult" || r?.status === "counselling_required" || r?.status === "notice_changed" || r?.status === "programme_unavailable") return { status: r.status };
    throw new ApiError("The enquiry function gave an answer that makes no sense", 502, "bad_response");
  }
}

/** The three anonymous reads, with the public (anon) key. */
export class PostgrestPublicCatalogue implements PublicCatalogue {
  constructor(private readonly cfg: Cfg & { anonKey: string }) {}
  private call<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    return rpc<T>({ baseUrl: this.cfg.baseUrl, apiKey: this.cfg.anonKey, token: this.cfg.anonKey, ...(this.cfg.fetch ? { fetch: this.cfg.fetch } : {}) }, name, args);
  }
  async programmes(): Promise<Programme[]> {
    return parseProgrammes(await this.call("public_programmes"));
  }
  async intakes(): Promise<Intake[]> {
    return parseIntakes(await this.call("public_intakes"));
  }
  async notice(lang: Lang): Promise<Notice | null> {
    const r = await this.call<{ id?: string; version?: number; language?: string; body?: Notice["body"] } | null>("public_notice", { p_lang: lang });
    if (r === null) return null;
    if (typeof r.id !== "string" || typeof r.version !== "number" || (r.language !== "en" && r.language !== "hi") || typeof r.body !== "object" || r.body === null) {
      throw new ApiError("The notice came back in a shape this code does not know", 502, "bad_response");
    }
    return { id: r.id, version: r.version, language: r.language, body: r.body };
  }
}
