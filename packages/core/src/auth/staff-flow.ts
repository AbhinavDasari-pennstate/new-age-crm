import type { Factor } from "./gotrue";

// After SSO a staff member is at aal1. What happens next depends only on their authenticator.
export type StaffStep = { step: "done" } | { step: "mfa_challenge"; factorId: string } | { step: "mfa_enrol" };

export function nextStaffStep(input: { aal: string | undefined; factors: Factor[] }): StaffStep {
  if (input.aal === "aal2") return { step: "done" };
  const totp = input.factors.find((f) => f.type === "totp" && f.status === "verified");
  return totp ? { step: "mfa_challenge", factorId: totp.id } : { step: "mfa_enrol" };
}

const MESSAGES: Record<string, string> = {
  sso_required: "Sign in with your college Google or Microsoft account.",
  email_not_verified: "Your college account has not confirmed this email address.",
  domain_not_allowed: "That email address is not one of your college's.",
  no_invitation: "There is no invitation for this account. Ask your administrator.",
  access_closed: "This account no longer has access. Ask your administrator.",
  not_signed_in: "Sign in first.",
};
export const staffClaimCodes: readonly string[] = Object.keys(MESSAGES);
export const staffClaimMessage = (code: string): string => MESSAGES[code] ?? "Sign-in did not complete. Try again, or ask your administrator.";
