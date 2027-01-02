import type { Template } from "./messaging-api";
import type { TplKey } from "./templates-copy";

// What the three Templates pages share about a text: the word for its state, who decided it and when, and where a system use goes.
export const TEMPLATES = "/staff/setup/templates";
export const ACTION = `${TEMPLATES}/action`;

export const CHANNEL_KEY: Record<Template["channel"], "kSms" | "kWhatsapp" | "kEmail"> = { sms: "kSms", whatsapp: "kWhatsapp", email: "kEmail" };
export const CATEGORY_KEY: Record<Template["category"], TplKey> = { utility: "catUtility", marketing: "catMarketing", authentication: "catAuthentication" };
export const SYSTEM_KEY: Record<NonNullable<Template["system_use"]>, TplKey> = {
  unknown_sender_reply: "sysUnknown", otp_fallback: "sysOtp", breach_notice: "sysBreach", draft_reminder: "sysDraft", fee_reminder: "sysFee", document_deficiency: "sysDocuments", seat_lost: "sysSeatLost",
};
/** The sign-in code and breach notice texts are the administrator's (setup.manage); everybody else only reads them. */
export const isAdminText = (use: Template["system_use"]): boolean => use === "otp_fallback" || use === "breach_notice";

export type Shown = "draft" | "submitted" | "approved" | "refused" | "paused" | "off";
export const shownState = (t: Template): Shown => (t.state === "rejected" ? "refused" : t.state === "approved" && !t.active ? "off" : t.state);
export const STATE_KEY: Record<Shown, TplKey> = { draft: "sDraft", submitted: "sSubmitted", approved: "sApproved", refused: "sRefused", paused: "sPaused", off: "sOff" };
export const STATE_TONE: Record<Shown, "plain" | "ok" | "warn" | "hot" | "muted"> = { draft: "plain", submitted: "warn", approved: "ok", refused: "hot", paused: "warn", off: "muted" };

/** The narrowing links of the list. Off is an approved text that is switched off, so it is with the approved ones. */
export const FILTERS = ["draft", "submitted", "approved", "rejected"] as const;
export type Filter = (typeof FILTERS)[number];

/** The date and person a list line carries: who last decided it, submitted it, or drafted it. The drafted line carries the last change's date (no draft date is kept). */
export function lastStep(t: Template): { at: string | null; by: string | null } {
  if (t.state === "draft") return { at: t.updated_at, by: t.created_by_name };
  if (t.state === "submitted") return { at: t.submitted_at, by: t.submitted_by_name };
  return { at: t.decided_at, by: t.decided_by_name };
}
