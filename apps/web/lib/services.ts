import { GoTrue, OtpService, PostgrestOtpGate, TurnstileVerifier } from "@newage/core/auth";
import type { OtpConfig } from "./config";

// The real adapters, built from configuration. Nothing here imports a fake: tests change the addresses in the
// environment and answer the calls at the other end.
export const otpGate = (cfg: { supabaseUrl: string; serviceKey: string }): PostgrestOtpGate => new PostgrestOtpGate({ baseUrl: cfg.supabaseUrl, serviceKey: cfg.serviceKey });

export function otpService(cfg: OtpConfig): OtpService {
  return new OtpService({
    captcha: new TurnstileVerifier({ secret: cfg.turnstileSecret, ...(cfg.turnstileUrl ? { url: cfg.turnstileUrl } : {}) }),
    gate: otpGate(cfg),
    auth: new GoTrue({ baseUrl: cfg.supabaseUrl, anonKey: cfg.anonKey }),
    hashSecret: cfg.hashSecret,
  });
}
