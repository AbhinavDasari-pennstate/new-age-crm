import { otpLimits, type OtpChannel } from "./otp-policy";
import type { AuthBackend, CaptchaVerifier, GateResult, GatewayMessage, OtpGate, Session, SmsGateway, VerifyStatus } from "./ports";

// Local fakes for tests and for the e2e fake backend. Production code never imports this file.

// An SMS operator that scrubs like a DLT one: the template id must be registered and the text must be the
// registered template with the variable filled in.
export class FakeSmsGateway implements SmsGateway {
  attempts = 0;
  delivered: GatewayMessage[] = [];
  constructor(private readonly opts: { registered: Record<string, string> }) {}
  async send(m: GatewayMessage): Promise<{ id: string }> {
    this.attempts += 1;
    const template = this.opts.registered[m.templateId];
    if (template === undefined) throw new Error("template not registered");
    const [pre = "", post = ""] = template.split("{#var#}");
    if (!(m.text.startsWith(pre) && m.text.endsWith(post) && m.text.length > pre.length + post.length)) throw new Error("text does not match the registered template");
    this.delivered.push(m);
    return { id: `fake-${this.delivered.length}` };
  }
}

export class FakeCaptcha implements CaptchaVerifier {
  calls: { token: string; ip: string | null }[] = [];
  constructor(private readonly valid = "valid-captcha") {}
  async verify(token: string, ip: string | null): Promise<boolean> {
    this.calls.push({ token, ip });
    return token === this.valid;
  }
}

type Row = { id: string; channel: OtpChannel; identifier: string; ip: string; at: number; consumed: boolean; consumedAt?: number; via?: "whatsapp" };

// The same rules as app.otp_gate and friends, in memory, on an injected clock (milliseconds).
export class InMemoryOtpGate implements OtpGate {
  private rows: Row[] = [];
  private lockouts = new Map<string, { failed: number; windowStart: number; lockedUntil: number | null }>();
  private seq = 0;
  constructor(private readonly now: () => number = Date.now, private readonly lim: typeof otpLimits = otpLimits) {}

  private wait(pick: (r: Row) => boolean, windowMs: number, limit: number): number | null {
    const recent = this.rows.filter((r) => pick(r) && r.at > this.now() - windowMs).sort((a, b) => b.at - a.at).slice(0, limit);
    if (recent.length < limit) return null;
    return Math.max(1, Math.ceil(((recent[recent.length - 1] as Row).at + windowMs - this.now()) / 1000));
  }

  async gate(channel: OtpChannel, identifierHash: string, ipHash: string): Promise<GateResult> {
    if (!identifierHash || !ipHash) throw new Error("hashes are required");
    const lock = this.lockouts.get(identifierHash)?.lockedUntil;
    if (lock && lock > this.now()) return { allowed: false, reason: "locked", retryAfterSeconds: Math.max(1, Math.ceil((lock - this.now()) / 1000)) };
    const last = Math.max(0, ...this.rows.filter((r) => r.identifier === identifierHash).map((r) => r.at));
    if (last && last > this.now() - this.lim.cooldownSeconds * 1000) {
      return { allowed: false, reason: "cooldown", retryAfterSeconds: Math.max(1, Math.ceil((last + this.lim.cooldownSeconds * 1000 - this.now()) / 1000)) };
    }
    const H = 3_600_000;
    const D = 24 * H;
    const checks: ["identifier_limit" | "ip_limit" | "global_limit", number | null][] = [
      ["identifier_limit", this.wait((r) => r.identifier === identifierHash, H, this.lim.identifierHour)],
      ["identifier_limit", this.wait((r) => r.identifier === identifierHash, D, this.lim.identifierDay)],
      ["ip_limit", this.wait((r) => r.ip === ipHash, H, this.lim.ipHour)],
      ["ip_limit", this.wait((r) => r.ip === ipHash, D, this.lim.ipDay)],
      ["global_limit", channel === "sms" ? this.wait((r) => r.channel === "sms", D, this.lim.smsGlobalDay) : null],
    ];
    for (const [reason, wait] of checks) if (wait !== null) return { allowed: false, reason, retryAfterSeconds: wait };
    const id = `ticket-${++this.seq}`;
    this.rows.push({ id, channel, identifier: identifierHash, ip: ipHash, at: this.now(), consumed: false });
    return { allowed: true, ticketId: id };
  }

  async consume(channel: OtpChannel, identifierHash: string): Promise<boolean> {
    const row = this.rows
      .filter((r) => r.channel === channel && r.identifier === identifierHash && !r.consumed && r.at > this.now() - this.lim.ticketTtlSeconds * 1000)
      .sort((a, b) => b.at - a.at)[0];
    if (!row) return false;
    row.consumed = true;
    row.consumedAt = this.now();
    return true;
  }

  async markWhatsApp(identifierHash: string): Promise<boolean> {
    if (!identifierHash) throw new Error("hashes are required");
    const row = this.rows
      .filter((r) => r.channel === "sms" && r.identifier === identifierHash && r.consumedAt !== undefined && r.consumedAt > this.now() - 120_000)
      .sort((a, b) => (b.consumedAt ?? 0) - (a.consumedAt ?? 0))[0];
    if (!row) return false;
    row.via = "whatsapp";
    return true;
  }

  async via(identifierHash: string): Promise<"whatsapp" | null> {
    if (!identifierHash) throw new Error("hashes are required");
    const row = this.rows.filter((r) => r.channel === "sms" && r.identifier === identifierHash && r.at > this.now() - 600_000).sort((a, b) => b.at - a.at)[0];
    return row?.via ?? null;
  }

  async verifyStatus(identifierHash: string): Promise<VerifyStatus> {
    const lock = this.lockouts.get(identifierHash)?.lockedUntil;
    return lock && lock > this.now() ? { locked: true, retryAfterSeconds: Math.max(1, Math.ceil((lock - this.now()) / 1000)) } : { locked: false };
  }

  async recordVerify(identifierHash: string, success: boolean): Promise<VerifyStatus> {
    const current = await this.verifyStatus(identifierHash);
    if (current.locked) return current;
    if (success) {
      this.lockouts.delete(identifierHash);
      return { locked: false };
    }
    const prev = this.lockouts.get(identifierHash);
    const fresh = !prev || prev.windowStart < this.now() - this.lim.verifyWindowMinutes * 60_000;
    const failed = fresh ? 1 : prev.failed + 1;
    if (failed >= this.lim.verifyMaxFailures) {
      this.lockouts.set(identifierHash, { failed: 0, windowStart: this.now(), lockedUntil: this.now() + this.lim.lockoutMinutes * 60_000 });
    } else {
      this.lockouts.set(identifierHash, { failed, windowStart: fresh ? this.now() : (prev as { windowStart: number }).windowStart, lockedUntil: null });
    }
    return this.verifyStatus(identifierHash);
  }
}

// An identity provider that issues the code 123456 to whoever asks and remembers who was asked.
export class FakeAuthBackend implements AuthBackend {
  sent: { channel: OtpChannel; identifier: string }[] = [];
  constructor(private readonly code = "123456") {}
  async sendOtp(input: { channel: OtpChannel; identifier: string }): Promise<void> {
    this.sent.push(input);
  }
  async verifyOtp(input: { channel: OtpChannel; identifier: string; code: string }): Promise<{ ok: true; session: Session } | { ok: false; reason: "invalid" }> {
    if (input.code !== this.code || !this.sent.some((s) => s.identifier === input.identifier)) return { ok: false, reason: "invalid" };
    return { ok: true, session: { accessToken: `at-${input.identifier}`, refreshToken: `rt-${input.identifier}`, expiresIn: 3600, userId: `user-${input.identifier}` } };
  }
}
