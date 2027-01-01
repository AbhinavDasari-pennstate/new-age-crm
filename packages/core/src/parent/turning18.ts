import { ApiError, rpc, type OtpChannel, type OtpService, type Session } from "../auth";
import { isAdultOn, isoToday, type IsoDate } from "../enquiry/age";
import type { ContactProtector, ProtectedForDb } from "../enquiry/service";
import { DigiLockerError, type DigiLockerVerifier } from "./digilocker";

// Turning 18 (blueprint 7.0 "Turning 18", C-2). Two halves. The daily JOB opens a case on a child's 18th birthday, queues the
// notices, reminds, and erases frozen profiles on their 15th day; it takes the date as an argument, so a test runs any day with a
// fake clock. The CLAIM is the student's own: a code on their own contact (which proves the contact and moves nothing), then
// DigiLocker (which moves ownership in one database transaction) or, with no match, the staff-assisted recovery.

export type NoticeAudience = "parent" | "student";
export type NoticeKind = "first" | "reminder" | "recovery_started" | "recovery_approved" | "recovery_rejected" | "claimed";
/**
 * A notice names the case, who it is for and what it says. No name and no contact: the delivery channel looks the person up.
 * `cleared` is true once the written clearance is recorded in the database; until then the notice may not be sent.
 */
export type PendingNotice = { id: string; caseId: string; leadId: string; audience: NoticeAudience; kind: NoticeKind; dueOn: IsoDate; cleared: boolean };

export type ClaimStatus = "started" | "not_found" | "taken" | "has_profile" | "rate_limited";
export type ClaimDigiLockerStatus = "claimed" | "no_match" | "not_started" | "rate_limited";

export interface Turning18Writer {
  scan(on: IsoDate): Promise<{ casesOpened: number; reminders: number }>;
  pending(limit: number): Promise<PendingNotice[]>;
  markSent(noticeId: string): Promise<boolean>;
  eraseFrozen(on: IsoDate): Promise<number>;
  claimStart(userId: string, enquiryRef: string, dob: IsoDate, contactMasked: string): Promise<{ status: ClaimStatus; claimStatus?: string; leadId?: string }>;
  /** The contact the code went to, sealed the way a lead's contact is, to wait for the handover. */
  claimSeal(userId: string, contact: ProtectedForDb): Promise<"sealed" | "not_started">;
  claimDigiLocker(userId: string, tokenRef: string, name: string, dob: IsoDate): Promise<ClaimDigiLockerStatus>;
  requestRecovery(userId: string): Promise<"requested" | "not_started">;
  recordVerifiedDob(leadId: string, dob: IsoDate, on: IsoDate): Promise<"recorded" | "frozen" | "not_found">;
}

/**
 * Delivery is the messaging milestone's (R1-M10). A notifier is given cleared notices only; the rest stay queued, as all do until a
 * notifier exists.
 */
export interface Notifier {
  send(n: PendingNotice): Promise<void>;
}

export type DailyResult = { casesOpened: number; reminders: number; erased: number; delivered: number; failed: number; queued: number };

export class Turning18Job {
  constructor(private readonly deps: { writer: Turning18Writer; notifier?: Notifier; today?: () => IsoDate }) {}

  /** One day's work. `on` defaults to today; a test passes any date. A cleared notice is marked sent only after the notifier took it. */
  async run(on: IsoDate = this.deps.today?.() ?? isoToday()): Promise<DailyResult> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(on)) throw new Error("the daily job needs a date as YYYY-MM-DD");
    const scanned = await this.deps.writer.scan(on);
    const erased = await this.deps.writer.eraseFrozen(on);
    let delivered = 0;
    let failed = 0;
    const waiting = await this.deps.writer.pending(500);
    if (this.deps.notifier) {
      for (const n of waiting.filter((w) => w.cleared)) {
        try {
          await this.deps.notifier.send(n);
          await this.deps.writer.markSent(n.id);
          delivered += 1;
        } catch {
          failed += 1;
        }
      }
    }
    return { casesOpened: scanned.casesOpened, reminders: scanned.reminders, erased, delivered, failed, queued: waiting.length - delivered };
  }
}

// ---- the student's claim ----------------------------------------------------------------------------------------------------

export type ClaimStartResult =
  | { ok: true }
  | { ok: false; reason: "invalid_identifier" | "captcha_required" | "captcha_failed" | "invalid" }
  | { ok: false; reason: "rate_limited" | "locked"; retryAfterSeconds: number };
export type ClaimCodeResult =
  | { ok: true; session: Session; claimStatus: string }
  | { ok: false; reason: "invalid" | "not_found" | "taken" | "has_profile" | "rate_limited" }
  | { ok: false; reason: "locked"; retryAfterSeconds: number };

export class ClaimService {
  constructor(
    private readonly deps: {
      otp: OtpService;
      writer: Turning18Writer;
      digilocker: DigiLockerVerifier;
      endSession: (accessToken: string) => Promise<void>;
      mask: (contact: string) => string;
      /** Seals the student's own contact for the handover. Needed by complete() only. */
      protector?: ContactProtector;
      today?: () => IsoDate;
    },
  ) {}

  /** The form was checked by the page; this sends a code to the student's OWN contact. Nothing is looked up yet. */
  async start(input: { channel: Extract<OtpChannel, "sms" | "email">; contact: string; ip: string | null; captchaToken?: string | undefined }): Promise<ClaimStartResult> {
    const r = await this.deps.otp.requestOtp({ channel: input.channel, identifier: input.contact, ip: input.ip, captchaToken: input.captchaToken });
    return r.ok ? { ok: true } : r;
  }

  /** The code proves the contact. Only then are the reference and the date of birth looked up, so a wrong pair is audited and counted. */
  async complete(input: { channel: Extract<OtpChannel, "sms" | "email">; contact: string; code: string; enquiryRef: string; dob: IsoDate }): Promise<ClaimCodeResult> {
    const today = this.deps.today?.() ?? isoToday();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dob) || input.dob > today || !/^[A-Za-z0-9-]{4,40}$/.test(input.enquiryRef)) return { ok: false, reason: "invalid" };
    const verified = await this.deps.otp.verifyOtp({ channel: input.channel, identifier: input.contact, code: input.code });
    if (!verified.ok) return verified.reason === "locked" ? { ok: false, reason: "locked", retryAfterSeconds: verified.retryAfterSeconds } : { ok: false, reason: "invalid" };
    if (!this.deps.protector) throw new Error("the claim needs the contact keys to seal the student's own contact");
    let out;
    try {
      out = await this.deps.writer.claimStart(verified.session.userId, input.enquiryRef, input.dob, this.deps.mask(input.contact));
      if (out.status === "started") {
        // The contact the code went to becomes the profile's own contact at the handover (the parent's leaves it), so it is kept now,
        // sealed and bound to the profile, while the student is at the keyboard.
        const sealed = await this.deps.protector.protect(out.leadId ?? "", input.channel === "email" ? { email: input.contact } : { phone: input.contact });
        if ((await this.deps.writer.claimSeal(verified.session.userId, sealed)) !== "sealed") throw new Error("the claim could not seal the student's own contact");
      }
    } catch (e) {
      await this.deps.endSession(verified.session.accessToken).catch(() => undefined);
      throw e;
    }
    if (out.status === "started") return { ok: true, session: verified.session, claimStatus: out.claimStatus ?? "open" };
    // Not handed over: a code proves a contact, not a right to a profile.
    await this.deps.endSession(verified.session.accessToken).catch(() => undefined);
    return { ok: false, reason: out.status };
  }

  /** DigiLocker: a match moves ownership; anything else leaves it where it was. */
  async verifyWithDigiLocker(userId: string, code: string): Promise<{ ok: true } | { ok: false; reason: "no_match" | "not_started" | "rate_limited" | "declined" | "unavailable" | "method_unavailable" }> {
    let id;
    try {
      id = await this.deps.digilocker.exchange(code);
    } catch (e) {
      if (e instanceof DigiLockerError) return { ok: false, reason: e.code === "declined" ? "declined" : e.code === "not_configured" ? "method_unavailable" : "unavailable" };
      throw e;
    }
    const s = await this.deps.writer.claimDigiLocker(userId, id.tokenRef, id.name, id.dob);
    return s === "claimed" ? { ok: true } : { ok: false, reason: s };
  }

  /** With no match the claim goes to staff: a counsellor looks at an identity document and a team lead approves. */
  requestStaffCheck(userId: string): Promise<"requested" | "not_started"> {
    return this.deps.writer.requestRecovery(userId);
  }

  /** The student's age is not theirs to claim: a date in the future or under 18 is refused before any code is sent. */
  static dobProblem(dob: IsoDate, today: IsoDate = isoToday()): "invalid" | "not_adult" | null {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || dob > today) return "invalid";
    return isAdultOn(dob, today) ? null : "not_adult";
  }
}

// ---- adapter ---------------------------------------------------------------------------------------------------------------

type Cfg = { baseUrl: string; serviceKey: string; fetch?: typeof fetch };
const bad = (): ApiError => new ApiError("The turning-18 function gave an answer that makes no sense", 502, "bad_response");
const isStr = (v: unknown): v is string => typeof v === "string";

/** The api.svc_turning18_* and api.svc_*_frozen functions, with the service key. */
export class PostgrestTurning18Writer implements Turning18Writer {
  constructor(private readonly cfg: Cfg) {}
  private call<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    return rpc<T>({ baseUrl: this.cfg.baseUrl, apiKey: this.cfg.serviceKey, token: this.cfg.serviceKey, ...(this.cfg.fetch ? { fetch: this.cfg.fetch } : {}) }, name, args);
  }
  async scan(on: IsoDate): Promise<{ casesOpened: number; reminders: number }> {
    const r = await this.call<{ cases_opened?: unknown; reminders?: unknown }>("svc_turning18_scan", { p_on: on });
    if (typeof r?.cases_opened !== "number" || typeof r.reminders !== "number") throw bad();
    return { casesOpened: r.cases_opened, reminders: r.reminders };
  }
  async pending(limit: number): Promise<PendingNotice[]> {
    const r = await this.call<unknown>("svc_turning18_pending", { p_limit: limit });
    if (!Array.isArray(r)) throw bad();
    return r.map((x) => {
      const o = x as Record<string, unknown>;
      if (!isStr(o.id) || !isStr(o.case_id) || !isStr(o.lead_id) || !isStr(o.due_on) || (o.audience !== "parent" && o.audience !== "student") || !isStr(o.kind)) throw bad();
      return { id: o.id, caseId: o.case_id, leadId: o.lead_id, audience: o.audience, kind: o.kind as NoticeKind, dueOn: o.due_on, cleared: o.cleared === true };
    });
  }
  async markSent(noticeId: string): Promise<boolean> {
    const r = await this.call<{ status?: unknown }>("svc_turning18_sent", { p_notice: noticeId });
    if (r?.status === "sent") return true;
    if (r?.status === "not_found") return false;
    throw bad();
  }
  async eraseFrozen(on: IsoDate): Promise<number> {
    const r = await this.call<{ erased?: unknown }>("svc_erase_frozen", { p_on: on });
    if (typeof r?.erased !== "number") throw bad();
    return r.erased;
  }
  async claimStart(userId: string, enquiryRef: string, dob: IsoDate, contactMasked: string): Promise<{ status: ClaimStatus; claimStatus?: string; leadId?: string }> {
    const r = await this.call<{ status?: unknown; claim_status?: unknown; lead_id?: unknown }>("svc_turning18_claim_start", { p_user_id: userId, p_enquiry_ref: enquiryRef, p_dob: dob, p_contact_masked: contactMasked });
    if (r?.status === "started") {
      if (!isStr(r.lead_id)) throw bad();
      return { status: "started", leadId: r.lead_id, ...(isStr(r.claim_status) ? { claimStatus: r.claim_status } : {}) };
    }
    if (r?.status === "not_found" || r?.status === "taken" || r?.status === "has_profile" || r?.status === "rate_limited") return { status: r.status };
    throw bad();
  }
  async claimSeal(userId: string, c: ProtectedForDb): Promise<"sealed" | "not_started"> {
    const r = await this.call<{ status?: unknown }>("svc_turning18_claim_seal", {
      p_user_id: userId, p_phone_bidx: c.phone_bidx, p_phone_masked: c.phone_masked, p_phone_enc: c.phone_enc,
      p_email_bidx: c.email_bidx, p_email_masked: c.email_masked, p_email_enc: c.email_enc,
    });
    if (r?.status === "sealed" || r?.status === "not_started") return r.status;
    throw bad();
  }
  async claimDigiLocker(userId: string, tokenRef: string, name: string, dob: IsoDate): Promise<ClaimDigiLockerStatus> {
    const r = await this.call<{ status?: unknown }>("svc_turning18_claim_digilocker", { p_user_id: userId, p_digilocker_ref: tokenRef, p_name: name, p_dob: dob });
    if (r?.status === "claimed" || r?.status === "no_match" || r?.status === "not_started" || r?.status === "rate_limited") return r.status;
    throw bad();
  }
  async requestRecovery(userId: string): Promise<"requested" | "not_started"> {
    const r = await this.call<{ status?: unknown }>("svc_turning18_request_recovery", { p_user_id: userId });
    if (r?.status === "requested" || r?.status === "not_started") return r.status;
    throw bad();
  }
  async recordVerifiedDob(leadId: string, dob: IsoDate, on: IsoDate): Promise<"recorded" | "frozen" | "not_found"> {
    const r = await this.call<{ status?: unknown }>("svc_record_verified_dob", { p_lead_id: leadId, p_dob: dob, p_on: on });
    if (r?.status === "recorded" || r?.status === "frozen" || r?.status === "not_found") return r.status;
    throw bad();
  }
}
