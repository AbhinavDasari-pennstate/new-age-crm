import { containsAadhaar } from "../aadhaar";
import { ApiError, normaliseEmail, normalisePhone, rpc, type OtpChannel, type OtpService, type Session, type TokenClaims } from "../auth";
import { isAdultOn, isoToday, type IsoDate } from "../enquiry/age";
import type { Lang } from "../enquiry/catalogue";
import type { ContactProtector } from "../enquiry/service";
import type { DigiLockerVerifier } from "./digilocker";
import { DigiLockerError } from "./digilocker";

// The parent-led start (blueprint 7.0 steps 5 to 8) as the web server runs it. A parent opens the link a child shared, proves
// their contact with a code, proves they are an adult (DigiLocker when an approval is recorded, otherwise the interim
// declaration the college's lawyer signed off), reads the parent notice, and only then gives the child's details. Nothing about
// the child reaches the database before that last step, and the last step is one call that writes the profile, the contact, the
// owner link and the parent's consent together (api.svc_parent_create_child). Everything outside is behind a port.

export type ParentPathState = { open: boolean; method: null | "interim_declaration" | "digilocker" };
export type ParentRelation = "parent" | "legal_guardian";
export type ParentPurpose = "counselling_contact" | "contact_child_directly";
export const PARENT_PURPOSES: readonly ParentPurpose[] = ["counselling_contact", "contact_child_directly"];

export type ChildDraft = {
  firstName: string;
  lastName: string;
  state: string;
  programmeId: string | null;
  dob: IsoDate;
  relation: ParentRelation;
  purposes: ParentPurpose[];
  /** The child's own number, only with the consent to use it. */
  childPhone: string | null;
  noticeId: string;
  linkRef: string | null;
};
export type ChildProblem = "invalid_name" | "invalid_state" | "child_is_adult" | "bad_relation" | "bad_purposes" | "counselling_required" | "child_phone" | "invalid_contact";

const clean = (s: unknown, max: number): string => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** The child's form to the first problem, or null. The date is checked first, so a child who is 18 is never kept. */
export function validateChild(d: ChildDraft, today: IsoDate = isoToday()): ChildProblem | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.dob) || d.dob > today) return "invalid_name";
  if (isAdultOn(d.dob, today)) return "child_is_adult";
  if (clean(d.firstName, 100) === "" || clean(d.firstName, 100) !== d.firstName || clean(d.lastName, 100) !== d.lastName) return "invalid_name";
  // An Aadhaar number is never kept, in any field (blueprint C-4).
  if (containsAadhaar(d.firstName) || containsAadhaar(d.lastName)) return "invalid_name";
  if (clean(d.state, 100) === "" || clean(d.state, 100) !== d.state) return "invalid_state";
  if (containsAadhaar(d.state)) return "invalid_state";
  if (d.relation !== "parent" && d.relation !== "legal_guardian") return "bad_relation";
  if (!Array.isArray(d.purposes) || d.purposes.some((p) => !PARENT_PURPOSES.includes(p)) || new Set(d.purposes).size !== d.purposes.length) return "bad_purposes";
  if (!d.purposes.includes("counselling_contact")) return "counselling_required";
  // The child's number and the consent to use it come together or not at all.
  const wantsChild = d.purposes.includes("contact_child_directly");
  if (wantsChild !== (d.childPhone !== null && d.childPhone !== "")) return "child_phone";
  if (d.childPhone && normalisePhone(d.childPhone) === null) return "child_phone";
  return null;
}

/** The parent's verified contact, from the claims of the session the code opened. */
export function contactFromClaims(c: TokenClaims): { channel: Extract<OtpChannel, "sms" | "email">; contact: string } | null {
  if (c.email) {
    const e = normaliseEmail(c.email);
    if (e) return { channel: "email", contact: e };
  }
  if (c.phone) {
    const p = normalisePhone(c.phone.startsWith("+") ? c.phone : `+${c.phone}`);
    if (p) return { channel: "sms", contact: p };
  }
  return null;
}

// ---- ports -----------------------------------------------------------------------------------------------------------------

export type BeginOutcome = { status: "ready"; verified: boolean } | { status: "closed" | "taken" };
export type VerifyOutcome = { status: "verified" | "closed" | "not_ready" | "method_unavailable" | "not_adult" };
export type CreateChildRow = {
  userId: string; leadId: string; draft: ChildDraft;
  contact: { phone_bidx: string | null; phone_masked: string | null; phone_enc: string | null; email_bidx: string | null; email_masked: string | null; email_enc: string | null };
  altPhoneEnc: string | null;
};
export type CreateChildOutcome =
  | { status: "created"; leadId: string; enquiryRef: string }
  | { status: "already_added"; leadId: string }
  | { status: "closed" | "not_verified" | "child_is_adult" | "notice_changed" | "counselling_required" | "programme_unavailable" | "too_many" };

export interface ParentWriter {
  pathState(): Promise<ParentPathState>;
  notice(lang: Lang): Promise<{ id: string; version: number; body: unknown } | null>;
  linkOpen(linkRef: string, programmeHint: string | null): Promise<"opened" | "closed">;
  begin(userId: string): Promise<BeginOutcome>;
  verify(userId: string, method: "interim_declaration" | "digilocker", ref: string | null, name: string, dob: IsoDate): Promise<VerifyOutcome>;
  createChild(row: CreateChildRow): Promise<CreateChildOutcome>;
}

// ---- the service -----------------------------------------------------------------------------------------------------------

export type ParentStartResult =
  | { ok: true }
  | { ok: false; reason: "closed" | "invalid_identifier" | "captcha_required" | "captcha_failed" }
  | { ok: false; reason: "rate_limited" | "locked"; retryAfterSeconds: number };
export type ParentCodeResult =
  | { ok: true; session: Session; verified: boolean }
  | { ok: false; reason: "invalid" | "taken" | "closed" }
  | { ok: false; reason: "locked"; retryAfterSeconds: number };
export type ParentVerifyResult = { ok: true } | { ok: false; reason: "closed" | "not_ready" | "method_unavailable" | "not_adult" | "invalid" | "declined" | "unavailable" };
export type AddChildResult = { ok: true; leadId: string; enquiryRef: string } | { ok: false; reason: ChildProblem | Exclude<CreateChildOutcome["status"], "created" | "already_added"> | "already_added" };

export class ParentService {
  constructor(
    private readonly deps: {
      otp: OtpService;
      writer: ParentWriter;
      protector: ContactProtector;
      digilocker: DigiLockerVerifier;
      endSession: (accessToken: string) => Promise<void>;
      newId?: () => string;
      today?: () => IsoDate;
    },
  ) {}

  /** What the page needs to decide between the closed page and the form, and which way of proving an adult is open. */
  state(): Promise<ParentPathState> {
    return this.deps.writer.pathState();
  }

  /** The notice to parents in the page language, or null when none is published (the path then cannot take a consent). */
  notice(lang: Lang): Promise<{ id: string; version: number; body: unknown } | null> {
    return this.deps.writer.notice(lang);
  }

  /** The way offered today: DigiLocker only when the database allows it AND an adapter is set up. */
  async method(): Promise<"closed" | "digilocker" | "interim_declaration"> {
    const s = await this.deps.writer.pathState();
    if (!s.open || s.method === null) return "closed";
    return s.method === "digilocker" && this.deps.digilocker.configured ? "digilocker" : "interim_declaration";
  }

  /** Check the path is open and send the code. The link row is written here, when a parent asks for a code, and holds nothing about anyone. */
  async start(input: { channel: Extract<OtpChannel, "sms" | "email">; contact: string; linkRef: string | null; programmeHint: string | null; ip: string | null; captchaToken?: string | undefined }): Promise<ParentStartResult> {
    if ((await this.deps.writer.pathState()).open !== true) return { ok: false, reason: "closed" };
    const r = await this.deps.otp.requestOtp({ channel: input.channel, identifier: input.contact, ip: input.ip, captchaToken: input.captchaToken });
    if (!r.ok) return r;
    if (input.linkRef) await this.deps.writer.linkOpen(input.linkRef, input.programmeHint);
    return { ok: true };
  }

  /** Check the code, then make the parent account. A contact that belongs to someone else's account gets no session. */
  async complete(input: { channel: Extract<OtpChannel, "sms" | "email">; contact: string; code: string }): Promise<ParentCodeResult> {
    const verified = await this.deps.otp.verifyOtp({ channel: input.channel, identifier: input.contact, code: input.code });
    if (!verified.ok) return verified.reason === "locked" ? { ok: false, reason: "locked", retryAfterSeconds: verified.retryAfterSeconds } : { ok: false, reason: "invalid" };
    let begun: BeginOutcome;
    try {
      begun = await this.deps.writer.begin(verified.session.userId);
    } catch (e) {
      await this.deps.endSession(verified.session.accessToken).catch(() => undefined);
      throw e;
    }
    if (begun.status === "ready") return { ok: true, session: verified.session, verified: begun.verified };
    await this.deps.endSession(verified.session.accessToken).catch(() => undefined);
    return { ok: false, reason: begun.status };
  }

  /** The interim declaration: the parent's name and date of birth, checked adult here and again in the database, and not stored. */
  async declare(userId: string, input: { name: string; dob: IsoDate }): Promise<ParentVerifyResult> {
    const name = clean(input.name, 200);
    const today = this.deps.today?.() ?? isoToday();
    if (name === "" || !/^\d{4}-\d{2}-\d{2}$/.test(input.dob) || input.dob > today) return { ok: false, reason: "invalid" };
    if (!isAdultOn(input.dob, today)) return { ok: false, reason: "not_adult" };
    const r = await this.deps.writer.verify(userId, "interim_declaration", null, name, input.dob);
    return r.status === "verified" ? { ok: true } : { ok: false, reason: r.status };
  }

  /** DigiLocker: the code the person came back with, exchanged for a verified name and date of birth. */
  async verifyWithDigiLocker(userId: string, code: string): Promise<ParentVerifyResult> {
    let id;
    try {
      id = await this.deps.digilocker.exchange(code);
    } catch (e) {
      if (e instanceof DigiLockerError) return { ok: false, reason: e.code === "declined" ? "declined" : e.code === "not_configured" ? "method_unavailable" : "unavailable" };
      throw e;
    }
    const r = await this.deps.writer.verify(userId, "digilocker", id.tokenRef, id.name, id.dob);
    return r.status === "verified" ? { ok: true } : { ok: false, reason: r.status };
  }

  /** The child step: one call, after the form passed and the parent's contact is known. */
  async addChild(userId: string, family: { channel: "sms" | "email"; contact: string }, draft: ChildDraft): Promise<AddChildResult> {
    const problem = validateChild(draft, this.deps.today?.());
    if (problem) return { ok: false, reason: problem };
    const leadId = this.deps.newId?.() ?? crypto.randomUUID();
    const contact = await this.deps.protector.protect(leadId, family.channel === "email" ? { email: family.contact } : { phone: family.contact });
    let altPhoneEnc: string | null = null;
    if (draft.childPhone) {
      const alt = normalisePhone(draft.childPhone);
      if (alt === null) return { ok: false, reason: "child_phone" };
      altPhoneEnc = (await this.deps.protector.protect(leadId, { phone: alt })).phone_enc;
    }
    const out = await this.deps.writer.createChild({ userId, leadId, draft, contact, altPhoneEnc });
    if (out.status === "created") return { ok: true, leadId: out.leadId, enquiryRef: out.enquiryRef };
    return { ok: false, reason: out.status };
  }
}

// ---- adapter ---------------------------------------------------------------------------------------------------------------

type Cfg = { baseUrl: string; serviceKey?: string; anonKey?: string; fetch?: typeof fetch };
const bad = (): ApiError => new ApiError("The parent start function gave an answer that makes no sense", 502, "bad_response");
const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): v is T => typeof v === "string" && (allowed as readonly string[]).includes(v);

/** The api.svc_parent_* functions, with the service key. Anything the database says that this code does not know is an error. */
export class PostgrestParentWriter implements ParentWriter {
  constructor(private readonly cfg: Cfg) {}
  private call<T>(name: string, args: Record<string, unknown> = {}, anon = false): Promise<T> {
    const key = anon ? (this.cfg.anonKey ?? this.cfg.serviceKey) : this.cfg.serviceKey;
    if (!key) throw new ApiError("The parent start is not set up with a key for this call", 500, "not_configured");
    return rpc<T>({ baseUrl: this.cfg.baseUrl, apiKey: key, token: key, ...(this.cfg.fetch ? { fetch: this.cfg.fetch } : {}) }, name, args);
  }
  async pathState(): Promise<ParentPathState> {
    const r = await this.call<{ open?: unknown; method?: unknown } | null>("parent_path_status", {}, true);
    if (typeof r?.open !== "boolean" || !(r.method === null || r.method === "interim_declaration" || r.method === "digilocker")) throw bad();
    return { open: r.open, method: r.method };
  }
  async notice(lang: Lang): Promise<{ id: string; version: number; body: unknown } | null> {
    const r = await this.call<{ id?: unknown; version?: unknown; body?: unknown } | null>("public_parent_notice", { p_lang: lang }, true);
    if (r === null) return null;
    if (typeof r.id !== "string" || typeof r.version !== "number" || typeof r.body !== "object" || r.body === null) throw bad();
    return { id: r.id, version: r.version, body: r.body };
  }
  async linkOpen(linkRef: string, programmeHint: string | null): Promise<"opened" | "closed"> {
    const r = await this.call<{ status?: unknown }>("svc_parent_link_open", { p_link_ref: linkRef, p_programme_hint: programmeHint });
    if (r?.status === "opened" || r?.status === "closed") return r.status;
    throw bad();
  }
  async begin(userId: string): Promise<BeginOutcome> {
    const r = await this.call<{ status?: unknown; verified?: unknown }>("svc_parent_begin", { p_user_id: userId });
    if (r?.status === "ready" && typeof r.verified === "boolean") return { status: "ready", verified: r.verified };
    if (r?.status === "closed" || r?.status === "taken") return { status: r.status };
    throw bad();
  }
  async verify(userId: string, method: "interim_declaration" | "digilocker", ref: string | null, name: string, dob: IsoDate): Promise<VerifyOutcome> {
    const r = await this.call<{ status?: unknown }>("svc_parent_verify", { p_user_id: userId, p_method: method, p_ref: ref, p_name: name, p_parent_dob: dob });
    if (oneOf(r?.status, ["verified", "closed", "not_ready", "method_unavailable", "not_adult"] as const)) return { status: r.status };
    throw bad();
  }
  async createChild(row: CreateChildRow): Promise<CreateChildOutcome> {
    const d = row.draft;
    const c = row.contact;
    const r = await this.call<{ status?: unknown; lead_id?: unknown; enquiry_ref?: unknown }>("svc_parent_create_child", {
      p_user_id: row.userId, p_lead_id: row.leadId, p_link_ref: d.linkRef, p_first_name: d.firstName, p_last_name: d.lastName || null, p_state: d.state,
      p_programme_ids: d.programmeId ? [d.programmeId] : [], p_child_dob: d.dob, p_relation: d.relation, p_notice_id: d.noticeId, p_purposes: d.purposes,
      p_phone_bidx: c.phone_bidx, p_phone_masked: c.phone_masked, p_phone_enc: c.phone_enc,
      p_email_bidx: c.email_bidx, p_email_masked: c.email_masked, p_email_enc: c.email_enc, p_alt_phone_enc: row.altPhoneEnc,
    });
    if (r?.status === "created" && typeof r.lead_id === "string" && typeof r.enquiry_ref === "string") return { status: "created", leadId: r.lead_id, enquiryRef: r.enquiry_ref };
    if (r?.status === "already_added" && typeof r.lead_id === "string") return { status: "already_added", leadId: r.lead_id };
    if (oneOf(r?.status, ["closed", "not_verified", "child_is_adult", "notice_changed", "counselling_required", "programme_unavailable", "too_many"] as const)) return { status: r.status };
    throw bad();
  }
}
