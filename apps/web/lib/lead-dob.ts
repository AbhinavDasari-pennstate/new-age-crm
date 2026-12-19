import type { NextResponse } from "next/server";
import type { BaseConfig } from "./config";
import { nowSeconds, setShortCookie } from "./session-server";
import { openValue, sealValue } from "./signed";

// A failed save of a new lead sends the person back to the form. Their date of birth is not in the address (it is read in the browser and
// travels as a form field), so it comes back in this short sealed cookie, for the Add lead page only, and the date boxes are filled in again.
export const LEAD_DOB_COOKIE = "na_lead_dob";
const KEEP_SECONDS = 300;

export function keepDob(res: NextResponse, cfg: BaseConfig, dob: string): NextResponse {
  setShortCookie(res, LEAD_DOB_COOKIE, sealValue({ dob }, cfg.sessionSecret, "lead_dob", nowSeconds() + KEEP_SECONDS), KEEP_SECONDS, "/staff/leads/new", cfg);
  return res;
}

export function keptDob(sealed: string | undefined, secret: string): string | null {
  const v = openValue<{ dob?: string }>(sealed, secret, "lead_dob", nowSeconds());
  return v?.dob && /^\d{4}-\d{2}-\d{2}$/.test(v.dob) ? v.dob : null;
}
