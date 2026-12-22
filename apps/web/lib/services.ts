import { GoTrue, OtpService, PostgrestOtpGate, TurnstileVerifier } from "@newage/core/auth";
import { HttpDigiLockerDocuments } from "@newage/core/documents";
import { ClaimService, HttpDigiLocker, NotConfiguredDigiLocker, ParentService, PostgrestParentWriter, PostgrestTurning18Writer, type DigiLockerVerifier } from "@newage/core/parent";
import { EnquiryService, PostgrestEnquiryWriter, PostgrestPublicCatalogue, type ContactProtector } from "@newage/core/enquiry";
import { contactProtector } from "./contact-crypto";
import type { EnquiryConfig, OtpConfig } from "./config";
import { maskIdentifier } from "./signed";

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
    endSession: (accessToken) => new GoTrue({ baseUrl: cfg.supabaseUrl, anonKey: cfg.anonKey }).logout(accessToken),
  });
}

// DigiLocker is off unless an address and a client id are set. NOT VERIFIED: the college holds no DigiLocker partner approval
// yet, so no real call has been made; the adapter speaks this app's own small contract (see core/parent/digilocker.ts).
export function digiLocker(cfg: { appUrl: string }, env: Record<string, string | undefined> = process.env): DigiLockerVerifier {
  const baseUrl = env.DIGILOCKER_BASE_URL?.trim();
  const clientId = env.DIGILOCKER_CLIENT_ID?.trim();
  return baseUrl && clientId ? new HttpDigiLocker({ baseUrl, clientId, redirectUri: `${cfg.appUrl}/api/v1/digilocker/callback` }) : new NotConfiguredDigiLocker();
}

/** The same gateway, for fetching documents; null when none is set up. */
export function digiLockerDocuments(cfg: { appUrl: string }, env: Record<string, string | undefined> = process.env): HttpDigiLockerDocuments | null {
  const baseUrl = env.DIGILOCKER_BASE_URL?.trim();
  const clientId = env.DIGILOCKER_CLIENT_ID?.trim();
  return baseUrl && clientId ? new HttpDigiLockerDocuments({ baseUrl, clientId, redirectUri: `${cfg.appUrl}/api/v1/digilocker/callback` }) : null;
}

const endSession = (cfg: { supabaseUrl: string; anonKey: string }) => (accessToken: string) => new GoTrue({ baseUrl: cfg.supabaseUrl, anonKey: cfg.anonKey }).logout(accessToken);

// The parent-led start: the same sign-in service and contact keys as the adult enquiry, and a writer that holds the service key.
export async function parentService(cfg: EnquiryConfig): Promise<ParentService> {
  return new ParentService({
    otp: otpService(cfg),
    writer: new PostgrestParentWriter({ baseUrl: cfg.supabaseUrl, serviceKey: cfg.serviceKey, anonKey: cfg.anonKey }),
    protector: await contactProtector(cfg),
    digilocker: digiLocker(cfg),
    endSession: endSession(cfg),
  });
}

// The student's claim at 18: a code on their own contact, then DigiLocker or a staff check. Only the code step (complete) seals the
// contact and so needs the contact keys: the other steps are built without them.
export function claimService(cfg: OtpConfig, protector?: ContactProtector): ClaimService {
  return new ClaimService({
    ...(protector ? { protector } : {}),
    otp: otpService(cfg),
    writer: new PostgrestTurning18Writer({ baseUrl: cfg.supabaseUrl, serviceKey: cfg.serviceKey }),
    digilocker: digiLocker(cfg),
    endSession: endSession(cfg),
    mask: maskIdentifier,
  });
}
