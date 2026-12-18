import { ApiError, decodeClaims, nextStaffStep, rpc, staffClaimCodes, type Session } from "@newage/core/auth";
import { NextResponse, type NextRequest } from "next/server";
import { baseConfig } from "../../../lib/config";
import { to, withQuery } from "../../../lib/http";
import { parseLang } from "../../../lib/messages";
import { gotrue, LANG_COOKIE, newSessionData, nowSeconds, PKCE_COOKIE, setSession, setShortCookie } from "../../../lib/session-server";

// Where Supabase Auth sends the staff member back after the college account said yes. Three things happen in
// order: the code becomes a session, the database decides whether this account is an invited staff member
// (api.claim_staff_access), and only then does a cookie exist.
export async function GET(req: NextRequest): Promise<NextResponse> {
  let cfg;
  try {
    cfg = baseConfig();
  } catch {
    return new NextResponse("Sign-in is not set up on this server.", { status: 503 });
  }
  const lang = parseLang(req.cookies.get(LANG_COOKIE)?.value);
  const fail = (code: string): NextResponse => {
    const res = to(cfg.appUrl, withQuery("/staff/sign-in", { error: code, lang }));
    setShortCookie(res, PKCE_COOKIE, "", 0, "/auth", cfg);
    setShortCookie(res, LANG_COOKIE, "", 0, "/auth", cfg);
    return res;
  };
  const code = req.nextUrl.searchParams.get("code");
  const verifier = req.cookies.get(PKCE_COOKIE)?.value;
  if (!code || !verifier) return fail("sso_failed");

  const gt = gotrue(cfg);
  let session: Session;
  try {
    session = await gt.exchangeCode({ authCode: code, codeVerifier: verifier });
  } catch {
    return fail("sso_failed");
  }
  try {
    await rpc({ baseUrl: cfg.supabaseUrl, apiKey: cfg.anonKey, token: session.accessToken }, "claim_staff_access");
  } catch (e) {
    await gt.logout(session.accessToken);
    return fail(e instanceof ApiError && staffClaimCodes.includes(e.message) ? e.message : "sso_failed");
  }

  let step;
  try {
    step = nextStaffStep({ aal: decodeClaims(session.accessToken).aal, factors: await gt.listFactors(session.accessToken) });
  } catch {
    await gt.logout(session.accessToken);
    return fail("sso_failed");
  }
  const res = to(cfg.appUrl, step.step === "done" ? "/staff" : "/staff/mfa");
  setSession(res, newSessionData("staff", session, nowSeconds(), { lang }), cfg);
  setShortCookie(res, PKCE_COOKIE, "", 0, "/auth", cfg);
  setShortCookie(res, LANG_COOKIE, "", 0, "/auth", cfg);
  return res;
}
