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

export class RenderError extends Error {
  constructor(readonly code: "bad_variables" | "bad_template" | "no_reference") {
    super(code);
  }
}

export function checkValues(count: number, values: string[]): void {
  if (values.length !== count) throw new RenderError("bad_variables");
  for (const v of values) {
    if (v.trim() === "" || v.length > MAX_VARIABLE_LENGTH || /[\p{Cc}\p{Cf}]/u.test(v)) throw new RenderError("bad_variables");
  }
}

/** The text a template becomes with its values in. The same text goes to the provider and, encrypted, onto the timeline. */
export function renderBody(t: Pick<TemplateView, "channel" | "body" | "variable_count">, values: string[], reference?: string | null): string {
  checkValues(t.variable_count, values);
  // The slot is filled in the template's own text, before the values go in, so a value that spells the slot stays as typed.
  if (hasReferenceSlot(t.body) && (typeof reference !== "string" || !REFERENCE.test(reference))) throw new RenderError("no_reference");
  const body = hasReferenceSlot(t.body) ? t.body.split(REFERENCE_SLOT).join(reference as string) : t.body;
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

/** The text as a person reads it before sending: each place a value goes shows as [1], [2], and the reference slot shows the person's reference. */
export function previewBody(t: Pick<TemplateView, "channel" | "body">, reference: string | null): string {
  let n = 0;
  const body = t.channel === "sms" ? t.body.replace(/\{#var#\}/g, () => `[${(n += 1)}]`) : t.body.replace(/\{\{(\d{1,2})\}\}/g, (_m, i: string) => `[${i}]`);
  return reference ? body.split(REFERENCE_SLOT).join(reference) : body;
}
