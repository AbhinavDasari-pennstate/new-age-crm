import type { OtpChannel } from "./otp-policy";

// Every outside service sits behind one of these. Production wires the real adapter; tests wire the fakes in ./fakes.

export type GatewayMessage = { to: string; senderId: string; templateId: string; text: string };
export interface SmsGateway {
  send(message: GatewayMessage): Promise<{ id: string }>;
}

// Abuse signal on the sign-in form (Cloudflare Turnstile). verify answers false for a token that is missing, spent or wrong.
export interface CaptchaVerifier {
  verify(token: string, ip: string | null): Promise<boolean>;
}

export type GateResult =
  | { allowed: true; ticketId: string }
  | { allowed: false; reason: "cooldown" | "identifier_limit" | "ip_limit" | "global_limit" | "locked"; retryAfterSeconds: number };
export type VerifyStatus = { locked: false } | { locked: true; retryAfterSeconds: number };

// The limits and counters. The real one is the Postgres functions behind api.svc_otp_*.
export interface OtpGate {
  gate(channel: OtpChannel, identifierHash: string, ipHash: string): Promise<GateResult>;
  consume(channel: OtpChannel, identifierHash: string): Promise<boolean>;
  verifyStatus(identifierHash: string): Promise<VerifyStatus>;
  recordVerify(identifierHash: string, success: boolean): Promise<VerifyStatus>;
  /** The hook sent the code on WhatsApp: note it on the request that send consumed. True when a request was marked. */
  markWhatsApp(identifierHash: string): Promise<boolean>;
  /** Where the newest code for this number went (asked for in the last ten minutes): "whatsapp", or null, which means SMS. */
  via(identifierHash: string): Promise<"whatsapp" | null>;
}

export type Session = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  userId: string;
};

// The identity provider's side of an OTP: Supabase Auth sends the code (through the Send SMS hook for phones) and checks it.
export interface AuthBackend {
  sendOtp(input: { channel: OtpChannel; identifier: string }): Promise<void>;
  verifyOtp(input: { channel: OtpChannel; identifier: string; code: string }): Promise<{ ok: true; session: Session } | { ok: false; reason: "invalid" }>;
}
