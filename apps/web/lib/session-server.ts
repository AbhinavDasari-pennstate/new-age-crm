import { decodeClaims, GoTrue, isStaffSso, openSession, rpc, sealSession, sessionPolicy, type Session, type SessionData, type SessionKind } from "@newage/core/auth";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { NextResponse } from "next/server";
import { baseConfig, type BaseConfig } from "./config";
import type { Lang } from "./messages";

export const SESSION_COOKIE = "na_session";
export const PKCE_COOKIE = "na_pkce";
export const OTP_COOKIE = "na_otp";
export const OTP_COOKIE_SECONDS = 600;
// The language picked on the staff sign-in page, kept for the round trip to Google or Microsoft and back.
export const LANG_COOKIE = "na_lang";
// What was typed on the sign-in form when it was refused, so the field is not emptied. Sealed, short-lived, one page.
export const TYPED_COOKIE = "na_typed";
// The application a reminder link pointed at, kept while the person signs in: the id alone, sealed, for one hour.
export const RESUME_COOKIE = "na_resume";
export const RESUME_SECONDS = 3600;

export const nowSeconds = (): number => Math.floor(Date.now() / 1000);

export const gotrue = (cfg: BaseConfig = baseConfig()): GoTrue => new GoTrue({ baseUrl: cfg.supabaseUrl, anonKey: cfg.anonKey });

export function newSessionData(kind: SessionKind, s: Session, now: number, keep?: { issuedAt?: number; lang?: Lang }): SessionData {
  const claims = decodeClaims(s.accessToken);
  return { kind, sub: s.userId, accessToken: s.accessToken, refreshToken: s.refreshToken, accessExp: claims.exp ?? now + s.expiresIn, issuedAt: keep?.issuedAt ?? now, lastActive: now, ...(keep?.lang ? { lang: keep.lang } : {}) };
}

const cookieBase = (cfg: BaseConfig) => ({ httpOnly: true, secure: cfg.secureCookies, sameSite: "lax" as const, path: "/" });

export function setSession(res: NextResponse, data: SessionData, cfg: BaseConfig = baseConfig()): void {
  res.cookies.set(SESSION_COOKIE, sealSession(data, cfg.sessionSecret), { ...cookieBase(cfg), maxAge: sessionPolicy[data.kind].absoluteSeconds });
}

export function clearSession(res: NextResponse, cfg: BaseConfig = baseConfig()): void {
  res.cookies.set(SESSION_COOKIE, "", { ...cookieBase(cfg), maxAge: 0 });
}

export function setShortCookie(res: NextResponse, name: string, value: string, seconds: number, path: string, cfg: BaseConfig = baseConfig()): void {
  res.cookies.set(name, value, { ...cookieBase(cfg), path, maxAge: seconds });
}

// The signed-in session for a page or handler, or a redirect to the right sign-in. proxy.ts has already checked
// the clocks and refreshed the tokens; this reads what it left.
export async function requireSession(kind: SessionKind): Promise<SessionData> {
  const cfg = baseConfig();
  const jar = await cookies();
  const raw = jar.get(SESSION_COOKIE)?.value;
  const r = raw ? openSession(raw, cfg.sessionSecret, nowSeconds()) : null;
  if (!r?.ok || r.session.kind !== kind) redirect(kind === "staff" ? "/staff/sign-in" : "/sign-in");
  return r.session;
}

// A staff-only page: a staff session AND a token that came from college SSO (R1-M4 follow-up 15). The session kind alone
// is not enough, so a one-time-code sign-in can never open a staff page, whatever else it carries.
export async function requireStaff(): Promise<SessionData> {
  const s = await requireSession("staff");
  if (!isStaffSso(decodeClaims(s.accessToken))) redirect("/staff/sign-in?error=sso_required");
  return s;
}

export const aalOf = (s: SessionData): string => decodeClaims(s.accessToken).aal ?? "aal1";

export const api = <T = unknown>(s: SessionData, name: string, args: Record<string, unknown> = {}, cfg: BaseConfig = baseConfig()): Promise<T> =>
  rpc<T>({ baseUrl: cfg.supabaseUrl, apiKey: cfg.anonKey, token: s.accessToken }, name, args);
