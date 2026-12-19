import { hashIdentifier } from "@newage/core/auth";
import { otpConfig } from "./config";
import { otpGate } from "./services";

// Whether the newest sign-in code for this phone number went on WhatsApp (the SMS operator did not take it). The sign-in screen says so.
// A note it cannot read is "by SMS": the screen must never fail for it.
export async function codeWentOnWhatsApp(phone: string): Promise<boolean> {
  try {
    const cfg = otpConfig();
    return (await otpGate(cfg).via(hashIdentifier(cfg.hashSecret, phone))) === "whatsapp";
  } catch {
    return false;
  }
}
