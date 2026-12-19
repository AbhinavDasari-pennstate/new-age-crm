import type { NextResponse } from "next/server";
import type { BaseConfig } from "./config";
import { nowSeconds, setShortCookie } from "./session-server";
import { openValue, sealValue } from "./signed";

// A refused save of a new lead sends the person back to the form. What they typed (an adult's draft, never a minor's) comes back in this
// short sealed cookie, for the Add lead page only: nothing of it is in the address, and none of it is readable in the cookie. The date of
// birth is read in the browser and travels only as a form field, so it rides in the same draft and the date boxes are filled in again.
export const LEAD_DRAFT_COOKIE = "na_lead_draft";
const KEEP_SECONDS = 300;
const PURPOSE = "lead_draft";

export type LeadDraft = { dob: string; first_name: string; last_name: string; phone: string; email: string; state: string; city: string; programme: string; source: string; assign: boolean };

const TEXT = ["first_name", "last_name", "phone", "email", "state", "city", "source"] as const;
const LIMIT = 254;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function keepDraft(res: NextResponse, cfg: BaseConfig, draft: LeadDraft): NextResponse {
  setShortCookie(res, LEAD_DRAFT_COOKIE, sealValue(draft, cfg.sessionSecret, PURPOSE, nowSeconds() + KEEP_SECONDS), KEEP_SECONDS, "/staff/leads/new", cfg);
  return res;
}

// What the cookie held, checked again field by field: the page never trusts its shape.
export function keptDraft(sealed: string | undefined, secret: string): LeadDraft | null {
  const v = openValue<Record<string, unknown>>(sealed, secret, PURPOSE, nowSeconds());
  if (!v || typeof v.dob !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v.dob)) return null;
  const text = (k: string): string => (typeof v[k] === "string" ? (v[k] as string).slice(0, LIMIT) : "");
  const out = { dob: v.dob, programme: typeof v.programme === "string" && UUID.test(v.programme) ? v.programme : "", assign: v.assign === true } as LeadDraft;
  for (const k of TEXT) out[k] = text(k);
  return out;
}
