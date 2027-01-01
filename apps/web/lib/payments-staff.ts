import type { Lang } from "./messages";
import { pay, type PayKey } from "./payments-copy";

// Small things the staff's payment pages share.

/** Who sees money on a list (every payment, or their programmes'). The database cuts the answers whatever this says; it only keeps the controls that would be refused out of sight. */
export const readsMoney = (roles: string[]): boolean => roles.some((r) => r === "DIR" || r === "ACC" || r === "MOF");
/** The figures, the file and the nightly checks: payment.view over everything. */
export const readsAll = (roles: string[]): boolean => roles.some((r) => r === "DIR" || r === "ACC");
export const recordsPayments = (roles: string[]): boolean => roles.includes("ACC");

/** The sentence for a code a form came back with. */
export function staffError(lang: Lang, code: string | undefined): string | null {
  if (!code) return null;
  const words: Record<string, PayKey> = { bad_range: "s_badRange", forbidden: "s_err_no_access" };
  const key = (words[code] ?? `s_err_${code}`) as PayKey;
  return ["s_badRange", "s_err_no_access", "s_err_mfa_required", "s_err_too_many", "s_err_bad_input"].includes(key) ? pay(lang, key) : pay(lang, "s_err_failed");
}
