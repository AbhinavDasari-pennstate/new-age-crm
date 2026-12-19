import type { TemplateView } from "./types";

// A template body has placeholders: {#var#} in a DLT SMS text, {{1}}, {{2}} in a WhatsApp or email text. The values come from
// staff typing into the send form, so they are checked here as well as in the form: nothing that could break out of the
// registered text (a line break, a control character) and nothing so long that a provider refuses it.

export const MAX_VARIABLE_LENGTH = 200;

export class RenderError extends Error {
  constructor(readonly code: "bad_variables" | "bad_template") {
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
export function renderBody(t: Pick<TemplateView, "channel" | "body" | "variable_count">, values: string[]): string {
  checkValues(t.variable_count, values);
  if (t.channel === "sms") {
    const parts = t.body.split("{#var#}");
    if (parts.length - 1 !== t.variable_count) throw new RenderError("bad_template");
    return parts.reduce((out, part, i) => out + part + (i < values.length ? (values[i] as string) : ""), "");
  }
  return t.body.replace(/\{\{(\d{1,2})\}\}/g, (_m, n: string) => {
    const v = values[Number(n) - 1];
    if (v === undefined) throw new RenderError("bad_template");
    return v;
  });
}
