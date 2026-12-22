import type { NextResponse } from "next/server";
import type { BaseConfig } from "./config";
import { nowSeconds, setShortCookie } from "./session-server";
import { openValue, sealValue } from "./signed";

// What is typed into a Leads search is a name or a phone number, so it never goes into an address, where the history of a shared office
// computer would keep it. Both search boxes post it to the action route, which keeps it here for ten minutes, sealed and httpOnly, for
// the person who typed it. The address only says that a search is on (?searched=1).
export const LEAD_SEARCH_COOKIE = "na_lead_search";
const KEEP_SECONDS = 600;
const PURPOSE = "lead_search";

/** Keep this search for this person, or forget the last one when there is no text. */
export function keepSearch(res: NextResponse, cfg: BaseConfig, sub: string, q: string | undefined): NextResponse {
  const sealed = q ? sealValue({ q, sub }, cfg.sessionSecret, PURPOSE, nowSeconds() + KEEP_SECONDS) : "";
  setShortCookie(res, LEAD_SEARCH_COOKIE, sealed, q ? KEEP_SECONDS : 0, "/staff/leads", cfg);
  return res;
}

/** The text this person last searched for, or undefined. */
export function keptSearch(sealed: string | undefined, secret: string, sub: string): string | undefined {
  const v = openValue<{ q?: unknown; sub?: unknown }>(sealed, secret, PURPOSE, nowSeconds());
  return v?.sub === sub && typeof v.q === "string" ? v.q : undefined;
}
