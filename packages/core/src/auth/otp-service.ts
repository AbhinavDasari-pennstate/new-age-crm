import { hashIdentifier, hashIp, normaliseEmail, normalisePhone, type OtpChannel } from "./otp-policy";
import type { AuthBackend, CaptchaVerifier, OtpGate, Session } from "./ports";

export type RequestOtpResult =
  | { ok: true }
  | { ok: false; reason: "invalid_identifier" | "captcha_required" | "captcha_failed" }
  | { ok: false; reason: "rate_limited" | "locked"; retryAfterSeconds: number };

export type VerifyOtpResult =
  | { ok: true; session: Session }
  | { ok: false; reason: "invalid" }
  | { ok: false; reason: "locked"; retryAfterSeconds: number };

// Applicant and guardian sign-in by OTP. Order matters: the bot check comes first and costs the caller nothing
// from the limits, then the limits (in Postgres), and only then does the identity provider send a code. The
// answer for an unknown and a known account is the same, so the form does not reveal who has an account.
export class OtpService {
  constructor(private readonly deps: { captcha: CaptchaVerifier; gate: OtpGate; auth: AuthBackend; hashSecret: string }) {}

  private normalise(channel: OtpChannel, identifier: string): string | null {
    return channel === "email" ? normaliseEmail(identifier) : normalisePhone(identifier);
  }

  async requestOtp(input: { channel: OtpChannel; identifier: string; ip: string | null; captchaToken?: string | undefined }): Promise<RequestOtpResult> {
    const identifier = this.normalise(input.channel, input.identifier);
    if (!identifier) return { ok: false, reason: "invalid_identifier" };
    if (!input.captchaToken?.trim()) return { ok: false, reason: "captcha_required" };
    if (!(await this.deps.captcha.verify(input.captchaToken, input.ip))) return { ok: false, reason: "captcha_failed" };
    return this.send(input.channel, identifier, input.ip);
  }

  /**
   * A code for a caller who has already signed in (a staff member identifying a person for a privacy request, R1-M12): the bot check
   * is skipped, the limits are not. Nothing public may call this; the caller's session decides who may.
   */
  async requestOtpTrusted(input: { channel: OtpChannel; identifier: string; ip: string | null }): Promise<RequestOtpResult> {
    const identifier = this.normalise(input.channel, input.identifier);
    if (!identifier) return { ok: false, reason: "invalid_identifier" };
    return this.send(input.channel, identifier, input.ip);
  }

  private async send(channel: OtpChannel, identifier: string, ip: string | null): Promise<RequestOtpResult> {
    const input = { channel, identifier, ip };
    const decision = await this.deps.gate.gate(input.channel, hashIdentifier(this.deps.hashSecret, identifier), hashIp(this.deps.hashSecret, input.ip ?? "unknown"));
    if (!decision.allowed) {
      return { ok: false, reason: decision.reason === "locked" ? "locked" : "rate_limited", retryAfterSeconds: decision.retryAfterSeconds };
    }
    await this.deps.auth.sendOtp({ channel: input.channel, identifier });
    return { ok: true };
  }

  async verifyOtp(input: { channel: OtpChannel; identifier: string; code: string }): Promise<VerifyOtpResult> {
    const identifier = this.normalise(input.channel, input.identifier);
    if (!identifier) return { ok: false, reason: "invalid" };
    const hash = hashIdentifier(this.deps.hashSecret, identifier);
    const before = await this.deps.gate.verifyStatus(hash);
    if (before.locked) return { ok: false, reason: "locked", retryAfterSeconds: before.retryAfterSeconds };

    const result = await this.deps.auth.verifyOtp({ channel: input.channel, identifier, code: input.code });
    const after = await this.deps.gate.recordVerify(hash, result.ok);
    if (result.ok) return result;
    return after.locked ? { ok: false, reason: "locked", retryAfterSeconds: after.retryAfterSeconds } : { ok: false, reason: "invalid" };
  }
}
