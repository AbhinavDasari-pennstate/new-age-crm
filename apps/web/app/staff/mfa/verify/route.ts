import { openSession } from "@newage/core/auth";
import { NextResponse, type NextRequest } from "next/server";
import { baseConfig } from "../../../../lib/config";
import { sameOrigin, to } from "../../../../lib/http";
import { readCappedForm } from "../../../../lib/read-capped";
import { gotrue, newSessionData, nowSeconds, SESSION_COOKIE, setSession } from "../../../../lib/session-server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Checks the authenticator code (for a new authenticator or an existing one) and swaps the session for an aal2 one.
export async function POST(req: NextRequest): Promise<NextResponse> {
  let cfg;
  try {
    cfg = baseConfig();
  } catch {
    return new NextResponse("Sign-in is not set up on this server.", { status: 503 });
  }
  if (!sameOrigin(req.headers, cfg.appUrl)) return new NextResponse(null, { status: 403 });
  const now = nowSeconds();
  const opened = openSession(req.cookies.get(SESSION_COOKIE)?.value ?? "", cfg.sessionSecret, now);
  if (!opened.ok || opened.session.kind !== "staff") return to(cfg.appUrl, "/staff/sign-in");

  const form = await readCappedForm(req);
  if (form instanceof NextResponse) return form;
  const factorId = String(form.get("factor_id") ?? "");
  const code = String(form.get("code") ?? "").replace(/\s+/g, "");
  if (!UUID.test(factorId) || !/^\d{6}$/.test(code)) return to(cfg.appUrl, "/staff/mfa?error=invalid");

  const gt = gotrue(cfg);
  try {
    const challengeId = await gt.challenge(opened.session.accessToken, factorId);
    const r = await gt.verifyFactor(opened.session.accessToken, factorId, challengeId, code);
    if (!r.ok) return to(cfg.appUrl, "/staff/mfa?error=invalid");
    const res = to(cfg.appUrl, "/staff");
    setSession(res, newSessionData("staff", r.session, now, { issuedAt: opened.session.issuedAt, ...(opened.session.lang ? { lang: opened.session.lang } : {}) }), cfg);
    return res;
  } catch {
    return to(cfg.appUrl, "/staff/mfa?error=unavailable");
  }
}
