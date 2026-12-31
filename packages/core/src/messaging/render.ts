import { containsAadhaar } from "../aadhaar";
import type { TemplateView } from "./types";

// A template body has placeholders: {#var#} in a DLT SMS text, {{1}}, {{2}} in a WhatsApp or email text. The values come from
// staff typing into the send form, so they are checked here as well as in the form: nothing that could break out of the
// registered text (a line break, a control character) and nothing so long that a provider refuses it.

export const MAX_VARIABLE_LENGTH = 200;

// The one place a message shows the person's enquiry reference (roadmap R1-M6: "in message footers"). A registered text (a DLT SMS, a Meta
// template) cannot be edited on its way out, so the slot is part of the text the administrator registers and enters, usually its last line.
// It is not a value staff fill in: it is not counted, and a value cannot bring it in.
export const REFERENCE_SLOT = "{{ref}}";
export const hasReferenceSlot = (body: string): boolean => body.includes(REFERENCE_SLOT);
const REFERENCE = /^[A-Z0-9][A-Z0-9-]{3,28}[A-Z0-9]$/;

// The one-tap withdraw link (R1-M12, C-1) goes the same way: a slot in the registered text of every marketing message, filled at send time with
// a signed link for this person and this purpose, and not counted as a value. For WhatsApp it is the variable after the reference.
export const WITHDRAW_SLOT = "{{withdraw}}";
export const hasWithdrawSlot = (body: string): boolean => body.includes(WITHDRAW_SLOT);
const ADDRESS = /^https?:\/\/[^\s]+$/;

// The link back to an unfinished application (R2-M3), in the reminder the abandonment job queues. It holds the application's opaque id
// and nothing about the person; the page behind it asks them to sign in.
export const RESUME_SLOT = "{{resume}}";
export const hasResumeSlot = (body: string): boolean => body.includes(RESUME_SLOT);

export class RenderError extends Error {
  constructor(readonly code: "bad_variables" | "bad_template" | "no_reference" | "no_withdraw_link" | "no_resume_link" | "has_aadhaar") {
    super(code);
  }
}

export function checkValues(count: number, values: string[]): void {
  if (values.length !== count) throw new RenderError("bad_variables");
  for (const v of values) {
    if (v.trim() === "" || v.length > MAX_VARIABLE_LENGTH || /[\p{Cc}\p{Cf}]/u.test(v)) throw new RenderError("bad_variables");
    // A message never carries an Aadhaar number, and the timeline keeps what was sent (blueprint C-4).
    if (containsAadhaar(v)) throw new RenderError("has_aadhaar");
  }
}

/** The text a template becomes with its values in. The same text goes to the provider and, encrypted, onto the timeline. */
export function renderBody(t: Pick<TemplateView, "channel" | "body" | "variable_count">, values: string[], reference?: string | null, withdrawUrl?: string | null, resumeUrl?: string | null): string {
  checkValues(t.variable_count, values);
  // The slots are filled in the template's own text, before the values go in, so a value that spells a slot stays as typed.
  if (hasReferenceSlot(t.body) && (typeof reference !== "string" || !REFERENCE.test(reference))) throw new RenderError("no_reference");
  if (hasWithdrawSlot(t.body) && (typeof withdrawUrl !== "string" || !ADDRESS.test(withdrawUrl))) throw new RenderError("no_withdraw_link");
  if (hasResumeSlot(t.body) && (typeof resumeUrl !== "string" || !ADDRESS.test(resumeUrl))) throw new RenderError("no_resume_link");
  let body = hasReferenceSlot(t.body) ? t.body.split(REFERENCE_SLOT).join(reference as string) : t.body;
  if (hasWithdrawSlot(body)) body = body.split(WITHDRAW_SLOT).join(withdrawUrl as string);
  if (hasResumeSlot(body)) body = body.split(RESUME_SLOT).join(resumeUrl as string);
  if (t.channel === "sms") {
    const parts = body.split("{#var#}");
    if (parts.length - 1 !== t.variable_count) throw new RenderError("bad_template");
    return parts.reduce((out, part, i) => out + part + (i < values.length ? (values[i] as string) : ""), "");
  }
  return body.replace(/\{\{(\d{1,2})\}\}/g, (_m, n: string) => {
    const v = values[Number(n) - 1];
    if (v === undefined) throw new RenderError("bad_template");
    return v;
  });
}

/** The text as a person reads it before sending: each place a value goes shows as [1], [2], the reference slot shows the person's reference and a link slot a placeholder. */
export function previewBody(t: Pick<TemplateView, "channel" | "body">, reference: string | null): string {
  let n = 0;
  const body = t.channel === "sms" ? t.body.replace(/\{#var#\}/g, () => `[${(n += 1)}]`) : t.body.replace(/\{\{(\d{1,2})\}\}/g, (_m, i: string) => `[${i}]`);
  return (reference ? body.split(REFERENCE_SLOT).join(reference) : body).split(WITHDRAW_SLOT).join("[withdraw link]").split(RESUME_SLOT).join("[application link]");
}
