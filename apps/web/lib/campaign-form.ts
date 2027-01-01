import type { NextResponse } from "next/server";
import type { BaseConfig } from "./config";
import { nowSeconds, setShortCookie } from "./session-server";
import { openValue, sealValue } from "./signed";

// A refused campaign post sends the person back to the form. What they typed comes back in this short sealed cookie, for the
// Campaigns pages only. The reference of a test is kept only when it names nobody (see the action route).
export const CAMPAIGN_FORM_COOKIE = "na_cmpform";
const KEEP_SECONDS = 120;
const PURPOSE = "cmpform";
const PATH = "/staff/campaigns";

export const CAMPAIGN_FORM_FIELDS = ["intent", "id", "name", "view_id", "template_id", "at", "ref"] as const;
export type CampaignFormValues = Record<(typeof CAMPAIGN_FORM_FIELDS)[number], string>;
const LIMIT = 200;

export function keepCampaignForm(res: NextResponse, cfg: BaseConfig, get: (k: keyof CampaignFormValues) => string): NextResponse {
  const values = Object.fromEntries(CAMPAIGN_FORM_FIELDS.map((k) => [k, get(k).slice(0, LIMIT)]));
  setShortCookie(res, CAMPAIGN_FORM_COOKIE, sealValue(values, cfg.sessionSecret, PURPOSE, nowSeconds() + KEEP_SECONDS), KEEP_SECONDS, PATH, cfg);
  return res;
}

// What the cookie held, checked again field by field.
export function keptCampaignForm(sealed: string | undefined, secret: string): CampaignFormValues | null {
  const v = openValue<Record<string, unknown>>(sealed, secret, PURPOSE, nowSeconds());
  if (!v || typeof v !== "object") return null;
  return Object.fromEntries(CAMPAIGN_FORM_FIELDS.map((k) => [k, typeof v[k] === "string" ? (v[k] as string).slice(0, LIMIT) : ""])) as CampaignFormValues;
}
