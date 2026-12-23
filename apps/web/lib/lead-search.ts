import type { NextResponse } from "next/server";
import type { BaseConfig } from "./config";
import { nowSeconds, setShortCookie } from "./session-server";
import { openValue, sealValue } from "./signed";

// What is typed into a Leads search is a name or a phone number, so it never goes into an address, where the history of a shared office
// computer would keep it. Both search boxes post it to the action route, which keeps it here for ten minutes, sealed and httpOnly, for
// the person who typed it. The address only says that a search is on (?searched=1).
export const LEAD_SEARCH_COOKIE = "na_lead_search";
const KEEP_SECONDS = 600;

/** Where one list keeps its search: the cookie, the pages that get it, and the purpose it is sealed for. */
type Box = { cookie: string; path: string; purpose: string };
const LEADS: Box = { cookie: LEAD_SEARCH_COOKIE, path: "/staff/leads", purpose: "lead_search" };
/** The Applications list searches the same way (its box holds a number, but a person may type a name into it). */
export const APPLICATION_SEARCH: Box = { cookie: "na_application_search", path: "/staff/applications", purpose: "application_search" };

/** Keep this search for this person, or forget the last one when there is no text. */
export function keepSearch(res: NextResponse, cfg: BaseConfig, sub: string, q: string | undefined, box: Box = LEADS): NextResponse {
  const sealed = q ? sealValue({ q, sub }, cfg.sessionSecret, box.purpose, nowSeconds() + KEEP_SECONDS) : "";
  setShortCookie(res, box.cookie, sealed, q ? KEEP_SECONDS : 0, box.path, cfg);
  return res;
}

/** The text this person last searched for, or undefined. */
export function keptSearch(sealed: string | undefined, secret: string, sub: string, box: Box = LEADS): string | undefined {
  const v = openValue<{ q?: unknown; sub?: unknown }>(sealed, secret, box.purpose, nowSeconds());
  return v?.sub === sub && typeof v.q === "string" ? v.q : undefined;
}
