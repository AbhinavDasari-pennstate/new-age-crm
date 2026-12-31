import type { OtpChannel } from "@newage/core/auth";
import { NextResponse, type NextRequest } from "next/server";
import { otpConfig } from "../../../../../../lib/config";
import { parseLang } from "../../../../../../lib/messages";
import { sameOrigin, to, withQuery } from "../../../../../../lib/http";
import { readCappedForm } from "../../../../../../lib/read-capped";
import { otpService } from "../../../../../../lib/services";
import { newSessionData, nowSeconds, OTP_COOKIE, RESUME_COOKIE, setSession, setShortCookie } from "../../../../../../lib/session-server";
import { openValue } from "../../../../../../lib/signed";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function POST(req: NextRequest): Promise<NextResponse> {
  let cfg;
  try {
    cfg = otpConfig();
  } catch {
    return new NextResponse("Sign-in is not set up on this server.", { status: 503 });
  }
  if (!sameOrigin(req.headers, cfg.appUrl)) return new NextResponse(null, { status: 403 });

  const form = await readCappedForm(req);
  if (form instanceof NextResponse) return form;
  const lang = parseLang(String(form.get("lang") ?? ""));
  const now = nowSeconds();
  const who = openValue<{ channel: OtpChannel; identifier: string }>(req.cookies.get(OTP_COOKIE)?.value, cfg.sessionSecret, "otp", now);
  if (!who) return to(cfg.appUrl, withQuery("/sign-in", { lang }));
  const back = (error: string, wait?: number): NextResponse => to(cfg.appUrl, withQuery("/sign-in/verify", { error, wait, lang }));

  const code = String(form.get("code") ?? "").replace(/\s+/g, "");
  if (!/^\d{4,8}$/.test(code)) return back("invalid");

  let result;
  try {
    result = await otpService(cfg).verifyOtp({ channel: who.channel, identifier: who.identifier, code });
  } catch {
    return back("unavailable");
  }
  if (!result.ok) return result.reason === "locked" ? back("locked", result.retryAfterSeconds) : back("invalid");

  // Signed out on a reminder link: back to it. Only an application id is ever put in the address.
  const kept = openValue<string>(req.cookies.get(RESUME_COOKIE)?.value, cfg.sessionSecret, "resume", now);
  const resume = typeof kept === "string" && UUID.test(kept) ? kept : null;
  const res = to(cfg.appUrl, resume ? `/account/resume/${resume}` : "/account");
  setSession(res, newSessionData("applicant", result.session, now, { lang }), cfg);
  setShortCookie(res, OTP_COOKIE, "", 0, "/", cfg);
  if (req.cookies.has(RESUME_COOKIE)) setShortCookie(res, RESUME_COOKIE, "", 0, "/", cfg);
  return res;
}
