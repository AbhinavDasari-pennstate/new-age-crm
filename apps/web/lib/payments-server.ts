import { paymentsConfigured } from "@newage/core/payments";
import type { NextResponse } from "next/server";
import type { BaseConfig } from "./config";
import type { MyPayments } from "./payments";
import { nowSeconds, setShortCookie } from "./session-server";
import { openValue, sealValue } from "./signed";

/** A page offers online payment only when the database says it is on and this server has a gateway. If only one does, it reads as off. */
export const onlineOpen = (v: MyPayments | null): boolean => !!v?.online && paymentsConfigured(process.env);

// What a member of staff typed into a payment form (a number, a note, an amount) never goes into an address: after a refusal, or to search,
// it comes back in a short sealed cookie, for that person and that page only.
export type TypedBox = { cookie: string; path: string; purpose: string };
export const PAYMENT_SEARCH: TypedBox = { cookie: "na_payment_search", path: "/staff/payments", purpose: "payment_search" };
export const RECORD_FORM: TypedBox = { cookie: "na_payment_record", path: "/staff/payments/new", purpose: "payment_record" };
export const CHECK_FORM: TypedBox = { cookie: "na_payment_check", path: "/staff/payments", purpose: "payment_check" };
export const GAP_FORM: TypedBox = { cookie: "na_payment_gap", path: "/staff/payments/checks", purpose: "payment_gap" };
export const FEE_FORM: TypedBox = { cookie: "na_fee_form", path: "/staff/setup/fees", purpose: "fee_form" };
const KEEP_SECONDS = 600;

/** Keep what this person typed, or forget what was kept when there is nothing. */
export function keepTyped<T extends Record<string, string>>(res: NextResponse, cfg: BaseConfig, box: TypedBox, sub: string, value: T | null): NextResponse {
  const sealed = value ? sealValue({ value, sub }, cfg.sessionSecret, box.purpose, nowSeconds() + KEEP_SECONDS) : "";
  setShortCookie(res, box.cookie, sealed, value ? KEEP_SECONDS : 0, box.path, cfg);
  return res;
}

export function typed<T extends Record<string, string>>(sealed: string | undefined, secret: string, box: TypedBox, sub: string): Partial<T> {
  const v = openValue<{ value?: T; sub?: unknown }>(sealed, secret, box.purpose, nowSeconds());
  return v?.sub === sub && v.value ? v.value : {};
}
