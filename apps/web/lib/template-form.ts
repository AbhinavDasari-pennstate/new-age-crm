import type { NextResponse } from "next/server";
import type { BaseConfig } from "./config";
import { nowSeconds, setShortCookie } from "./session-server";
import { openValue, sealValue } from "./signed";

// A refused template save or move sends the person back to the form. What they typed comes back in this short sealed cookie, for the Templates pages
// only, so the form is not emptied and the long text is not typed again. A template holds no personal data (the DLT text, the header, the
// provider's name for it), so nothing of a person is in it. A cookie holds about 4 KB: a text too long for that is not carried back.
export const TPL_FORM_COOKIE = "na_tplform";
const KEEP_SECONDS = 120;
const PURPOSE = "tplform";
const MAX_SEALED = 3800;
const PATH = "/staff/setup/templates";

export const TPL_FORM_FIELDS = [
  "id", "code", "name", "channel", "language", "category", "subject", "body", "dlt_template_id", "dlt_header", "dlt_category", "wa_template_name", "wa_approval_status", "system_use", "active", "note",
] as const;
export type TemplateFormValues = Record<(typeof TPL_FORM_FIELDS)[number], string>;

const LIMIT = 1600;

export function keepTemplateForm(res: NextResponse, cfg: BaseConfig, get: (k: string) => string): NextResponse {
  const values = Object.fromEntries(TPL_FORM_FIELDS.map((k) => [k, get(k).slice(0, LIMIT)]));
  const sealed = sealValue(values, cfg.sessionSecret, PURPOSE, nowSeconds() + KEEP_SECONDS);
  if (sealed.length <= MAX_SEALED) setShortCookie(res, TPL_FORM_COOKIE, sealed, KEEP_SECONDS, PATH, cfg);
  return res;
}

// What the cookie held, checked again field by field: the page never trusts its shape.
export function keptTemplateForm(sealed: string | undefined, secret: string): TemplateFormValues | null {
  const v = openValue<Record<string, unknown>>(sealed, secret, PURPOSE, nowSeconds());
  if (!v || typeof v !== "object") return null;
  return Object.fromEntries(TPL_FORM_FIELDS.map((k) => [k, typeof v[k] === "string" ? (v[k] as string).slice(0, LIMIT) : ""])) as TemplateFormValues;
}
