import type { OtpChannel } from "@newage/core/auth";
import { NextResponse, type NextRequest } from "next/server";
import { otpConfig } from "../../../../../../lib/config";
import { sameOrigin, to } from "../../../../../../lib/http";
import { otpService } from "../../../../../../lib/services";
import { newSessionData, nowSeconds, OTP_COOKIE, setSession, setShortCookie } from "../../../../../../lib/session-server";
import { openValue } from "../../../../../../lib/signed";

export async function POST(req: NextRequest): Promise<NextResponse> {
  let cfg;
  try {
    cfg = otpConfig();
  } catch {
    return new NextResponse("Sign-in is not set up on this server.", { status: 503 });
  }
  if (!sameOrigin(req.headers, cfg.appUrl)) return new NextResponse(null, { status: 403 });

  const now = nowSeconds();
  const who = openValue<{ channel: OtpChannel; identifier: string }>(req.cookies.get(OTP_COOKIE)?.value, cfg.sessionSecret, "otp", now);
  if (!who) return to(cfg.appUrl, "/sign-in");
  const back = (error: string, wait?: number): NextResponse => to(cfg.appUrl, `/sign-in/verify?error=${error}${wait ? `&wait=${wait}` : ""}`);

  const code = String((await req.formData()).get("code") ?? "").replace(/\s+/g, "");
  if (!/^\d{4,8}$/.test(code)) return back("invalid");

  let result;
  try {
    result = await otpService(cfg).verifyOtp({ channel: who.channel, identifier: who.identifier, code });
  } catch {
    return back("unavailable");
  }
  if (!result.ok) return result.reason === "locked" ? back("locked", result.retryAfterSeconds) : back("invalid");

  const res = to(cfg.appUrl, "/account");
  setSession(res, newSessionData("applicant", result.session, now), cfg);
  setShortCookie(res, OTP_COOKIE, "", 0, "/", cfg);
  return res;
}
