import { GoTrue, OtpService, PostgrestOtpGate, TurnstileVerifier } from "@newage/core/auth";
import { EnquiryService, PostgrestEnquiryWriter, PostgrestPublicCatalogue } from "@newage/core/enquiry";
import { contactProtector } from "./contact-crypto";
import type { EnquiryConfig, OtpConfig } from "./config";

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

export const publicCatalogue = (cfg: { supabaseUrl: string; anonKey: string }): PostgrestPublicCatalogue => new PostgrestPublicCatalogue({ baseUrl: cfg.supabaseUrl, anonKey: cfg.anonKey });

// The adult enquiry: the same sign-in service, a writer that holds the service key, and the app's contact keys.
export async function enquiryService(cfg: EnquiryConfig): Promise<EnquiryService> {
  return new EnquiryService({
    otp: otpService(cfg),
    writer: new PostgrestEnquiryWriter({ baseUrl: cfg.supabaseUrl, serviceKey: cfg.serviceKey }),
    protector: await contactProtector(cfg),
    endSession: (accessToken) => new GoTrue({ baseUrl: cfg.supabaseUrl, anonKey: cfg.anonKey }).logout(accessToken, "local"),
  });
}
