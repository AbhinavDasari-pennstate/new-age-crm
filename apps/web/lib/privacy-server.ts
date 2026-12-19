import { GoTrue, rpc } from "@newage/core/auth";
import { EnvelopeContactOpener, openExport, OtpCodePort, PostgrestPrivacyStore, PrivacyIdentifier, type RawExport } from "@newage/core/privacy";
import { NextResponse } from "next/server";
import { dpoContact, type OtpConfig } from "./config";
import { contactCrypto } from "./leads-crypto";
import { otpService } from "./services";

// The DPO's identification of a person (R1-M12), wired to the real adapters: the profile lookup and the audit through the service-role
// functions, the contact opened with the app's keys, the code sent and checked by the same OTP service the sign-in uses (its limits and
// its lockout apply), and the session a right code opens ended before anything else can use it.
export async function privacyIdentifier(cfg: OtpConfig): Promise<PrivacyIdentifier> {
  const { env } = await contactCrypto();
  const gotrue = new GoTrue({ baseUrl: cfg.supabaseUrl, anonKey: cfg.anonKey });
  return new PrivacyIdentifier({
    store: new PostgrestPrivacyStore({ baseUrl: cfg.supabaseUrl, serviceKey: cfg.serviceKey }),
    opener: new EnvelopeContactOpener(env),
    codes: new OtpCodePort(otpService(cfg), (accessToken) => gotrue.logout(accessToken, "local")),
  });
}

/** One service-role function: for the few steps that carry the server's evidence (the person was identified) instead of a token's claim. */
export const serviceCall = <T>(cfg: OtpConfig, fn: string, args: Record<string, unknown>): Promise<T> =>
  rpc<T>({ baseUrl: cfg.supabaseUrl, apiKey: cfg.serviceKey, token: cfg.serviceKey }, fn, args);

// The proof that the DPO identified a person a moment ago, carried between the pages that check the code and record the request:
// sealed, bound to the staff member and to the reference, and good for fifteen minutes. The reference is not put in an address.
export const IDENTIFIED_COOKIE = "na_privid";
export const IDENTIFIED_SECONDS = 900;
export const IDENTIFIED_PURPOSE = "privacy-identified";
export type Identified = { actor: string; ref: string; step: "code"; masked: string } | { actor: string; ref: string; step: "ok"; leadId: string };
export const isIdentified = (v: unknown): v is Identified => {
  const o = v as { actor?: unknown; ref?: unknown; step?: unknown; leadId?: unknown } | null;
  return typeof o === "object" && o !== null && typeof o.actor === "string" && typeof o.ref === "string" && (o.step === "code" && typeof (o as { masked?: unknown }).masked === "string" || (o.step === "ok" && typeof o.leadId === "string"));
};

/** The lines that close every reply the DPO sends: who to write to next, in both languages, because the person reads the reply on their own
 *  page in whichever language they chose, not the one the desk was in. Empty only on a server with no DPO set (the enquiry refuses to run there). */
export function dpoFooter(): string {
  const d = dpoContact();
  if (!d) return "";
  const who = [d.name, d.email, d.phone].filter(Boolean).join(", ");
  return [`Data Protection Officer: ${who}`, `डेटा संरक्षण अधिकारी: ${who}`].join("\n");
}

/** The access file: the rows api.privacy_export returned, notes opened, as a download. Never cached, never shown in a page. */
export async function exportFile(raw: RawExport): Promise<NextResponse> {
  const { env } = await contactCrypto();
  const file = await openExport(env, raw);
  return new NextResponse(JSON.stringify(file, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="newage-data-${raw.enquiry_ref}.json"`,
      "Cache-Control": "no-store, private",
    },
  });
}
