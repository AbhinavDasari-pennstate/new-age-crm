import { normaliseEmail, normalisePhone } from "@newage/core/auth";
import type { EnquiryDraft } from "@newage/core/enquiry";
import { ENQUIRY_PURPOSES, type Purpose } from "@newage/core/enquiry";
import { isState } from "./states";

// The enquiry form, read from a POST. The draft stays between the form and the code page in one sealed cookie (see
// signed.ts: encrypted, not just signed) that only this server can read; it is never put in an address.
export const ENQUIRY_COOKIE = "na_enq";
export const ENQUIRY_SECONDS = 900;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clean = (v: FormDataEntryValue | null, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** The form to a draft. A field that is not usable becomes an empty string, which validateDraft reports by name. */
export function draftFromForm(form: FormData): EnquiryDraft {
  // One box for "mobile number or email": an address has an @, a number does not.
  const raw = clean(form.get("identifier"), 254);
  const channel = raw.includes("@") ? "email" : "sms";
  const state = clean(form.get("state"), 100);
  const programme = clean(form.get("programme"), 40);
  return {
    firstName: clean(form.get("first_name"), 100),
    lastName: clean(form.get("last_name"), 100),
    state: isState(state) ? state : "",
    programmeId: UUID.test(programme) ? programme : null,
    dob: clean(form.get("dob"), 10),
    channel,
    contact: (channel === "email" ? normaliseEmail(raw) : normalisePhone(raw)) ?? "",
    purposes: [...new Set(form.getAll("purpose").map(String))].filter((p): p is Purpose => (ENQUIRY_PURPOSES as readonly string[]).includes(p)),
    noticeId: clean(form.get("notice_id"), 40),
    source: form.get("source") === "widget" ? "widget" : "web_enquiry",
  };
}

/** A sealed draft back from the cookie, checked for the shape this code wrote. Anything else is no draft. */
export function isDraft(v: unknown): v is EnquiryDraft {
  if (typeof v !== "object" || v === null) return false;
  const d = v as Record<string, unknown>;
  const text = (k: string): boolean => typeof d[k] === "string";
  return (
    text("firstName") && text("lastName") && text("state") && text("dob") && text("contact") && text("noticeId") &&
    (d.programmeId === null || typeof d.programmeId === "string") && (d.channel === "sms" || d.channel === "email") &&
    (d.source === "web_enquiry" || d.source === "widget") && Array.isArray(d.purposes) && d.purposes.every((p) => typeof p === "string")
  );
}
