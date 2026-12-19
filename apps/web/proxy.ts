import { decodeClaims, GoTrue, isStaffSso, openSession, sealSession, sessionPolicy, touchSession, type SessionData } from "@newage/core/auth";
import { NextResponse, type NextRequest } from "next/server";
import { baseConfig, ConfigError } from "./lib/config";
import { replaceCookie, withQuery } from "./lib/http";
import { newSessionData, nowSeconds, SESSION_COOKIE } from "./lib/session-server";

// The session guard for the signed-in areas (blueprint section 5): every request checks both clocks, moves the idle
// clock, refreshes the Supabase tokens before they lapse, and ends a session that has run out at Supabase Auth too.
const REFRESH_WITHIN_SECONDS = 120;

const area = (path: string): "staff" | "applicant" => (path.startsWith("/staff") ? "staff" : "applicant");

export async function proxy(req: NextRequest): Promise<NextResponse> {
  const path = req.nextUrl.pathname;
  if (path === "/staff/sign-in") return NextResponse.next();

  let cfg;
  try {
    cfg = baseConfig();
  } catch (e) {
    if (e instanceof ConfigError) return new NextResponse("Sign-in is not set up on this server.", { status: 503, headers: { "Cache-Control": "no-store, private" } });
    throw e;
  }
  const kind = area(path);
  const signIn = kind === "staff" ? "/staff/sign-in" : "/sign-in";
  const go = (q: Record<string, string | undefined> = {}): NextResponse => NextResponse.redirect(new URL(withQuery(signIn, q), cfg.appUrl), 303);
  const clear = (res: NextResponse): NextResponse => {
    res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, secure: cfg.secureCookies, sameSite: "lax", path: "/", maxAge: 0 });
    return res;
  };

  const raw = req.cookies.get(SESSION_COOKIE)?.value;
  if (!raw) return go();
  const now = nowSeconds();
  const opened = openSession(raw, cfg.sessionSecret, now);
  const gotrue = new GoTrue({ baseUrl: cfg.supabaseUrl, anonKey: cfg.anonKey });
  if (!opened.ok) {
    if (opened.reason === "idle" || opened.reason === "absolute") {
      await gotrue.logout(opened.session.accessToken);
      return clear(go({ expired: opened.reason, lang: opened.session.lang }));
    }
    return clear(go());
  }
  let session: SessionData = touchSession(opened.session, now);
  if (session.kind !== kind) return go();
  // A staff session must come from college SSO (R1-M4 follow-up 15); the pages and routes check it again.
  if (kind === "staff" && !isStaffSso(decodeClaims(session.accessToken))) {
    await gotrue.logout(session.accessToken);
    return clear(go({ error: "sso_required", lang: session.lang }));
  }
  // The language switch is a link with ?lang=hi or ?lang=en; the choice then stays with the session on every screen.
  const asked = req.nextUrl.searchParams.get("lang");
  if (asked === "hi" || asked === "en") session = { ...session, lang: asked };

  if (session.accessExp - now < REFRESH_WITHIN_SECONDS) {
    try {
      const fresh = await gotrue.refresh(session.refreshToken);
      session = newSessionData(session.kind, fresh, now, { issuedAt: session.issuedAt, ...(session.lang ? { lang: session.lang } : {}) });
    } catch {
      return clear(go({ expired: "refresh", lang: session.lang }));
    }
  }

  const sealed = sealSession(session, cfg.sessionSecret);
  const headers = new Headers(req.headers);
  headers.set("cookie", replaceCookie(req.headers.get("cookie"), SESSION_COOKIE, sealed));
  const res = NextResponse.next({ request: { headers } });
  res.cookies.set(SESSION_COOKIE, sealed, { httpOnly: true, secure: cfg.secureCookies, sameSite: "lax", path: "/", maxAge: sessionPolicy[session.kind].absoluteSeconds });
  return res;
}

export const config = { matcher: ["/staff/:path*", "/account/:path*"] };
