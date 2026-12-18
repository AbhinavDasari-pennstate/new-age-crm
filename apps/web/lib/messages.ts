import { staffClaimMessage } from "@newage/core/auth";

// Every sentence a sign-in page can show. The address carries a short code, never text, so a crafted link
// cannot put its own words on our page.
export const SIGN_IN_MESSAGES: Record<string, string> = {
  invalid_identifier: "Enter a valid email address or a 10 digit Indian mobile number.",
  captcha_required: "Complete the check below, then try again.",
  captcha_failed: "The check did not pass. Try again.",
  rate_limited: "Too many codes were asked for. Wait a little, then try again.",
  locked: "Too many wrong codes. Wait a little, then try again.",
  invalid: "That code is not right. Check it and try again.",
  unavailable: "Sign-in is not working right now. Try again in a few minutes.",
  signed_out: "You are logged out on this device.",
};

export const EXPIRY_MESSAGES: Record<string, string> = {
  idle: "You were signed out after a while with no activity.",
  absolute: "Your sign-in time is over. Sign in again.",
  refresh: "Your sign-in could not be renewed. Sign in again.",
};

export const STAFF_SIGN_IN_MESSAGES: Record<string, string> = { sso_failed: "Sign-in did not complete. Try again, or ask your administrator." };
export const staffSignInMessage = (code: string | undefined): string | null => (code ? (STAFF_SIGN_IN_MESSAGES[code] ?? staffClaimMessage(code)) : null);

export const MFA_MESSAGES: Record<string, string> = {
  invalid: "That code is not right. Check the app and try again.",
  unavailable: "The authenticator check is not working right now. Try again in a few minutes.",
};

export const USER_DONE_MESSAGES: Record<string, string> = {
  invite: "Invitation recorded.",
  grant: "Request recorded.",
  approve: "Request approved.",
  reject: "Request rejected.",
  revoke: "Role ended.",
  offboard: "Access closed.",
};

// "Try again in 3 minutes", from a number of seconds that came from our own redirect.
export function waitText(raw: string | undefined): string {
  const s = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(s) || s <= 0) return "";
  return s < 90 ? ` Try again in ${s} seconds.` : ` Try again in ${Math.ceil(s / 60)} minutes.`;
}
