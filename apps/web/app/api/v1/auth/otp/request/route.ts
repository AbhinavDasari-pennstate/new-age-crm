import { normaliseEmail, normalisePhone } from "@newage/core/auth";
import { NextResponse, type NextRequest } from "next/server";
import { otpConfig } from "../../../../../../lib/config";
import { parseLang } from "../../../../../../lib/messages";
import { sameOrigin, to, withQuery } from "../../../../../../lib/http";
import { otpService } from "../../../../../../lib/services";
import { requestIp } from "../../../../../../lib/config";
import { nowSeconds, OTP_COOKIE, setShortCookie } from "../../../../../../lib/session-server";
import { sealValue } from "../../../../../../lib/signed";

export const OTP_COOKIE_SECONDS = 600;

export async function POST(req: NextRequest): Promise<NextResponse> {
  let cfg;
  try {
    cfg = otpConfig();
  } catch {
    return new NextResponse("Sign-in is not set up on this server.", { status: 503 });
  }
  if (!sameOrigin(req.headers, cfg.appUrl)) return new NextResponse(null, { status: 403 });

  const form = await req.formData();
  const channel = form.get("channel") === "email" ? "email" : "sms";
  const raw = String(form.get("identifier") ?? "");
  const lang = parseLang(String(form.get("lang") ?? ""));
  const back = (error: string, wait?: number): NextResponse => to(cfg.appUrl, withQuery("/sign-in", { error, wait, lang, by: channel === "email" ? "email" : undefined }));

  let result;
  try {
    result = await otpService(cfg).requestOtp({ channel, identifier: raw, ip: requestIp(req.headers, cfg.trustedHops), captchaToken: String(form.get("cf-turnstile-response") ?? "") });
  } catch {
    return back("unavailable");
  }
  if (!result.ok) return back(result.reason, "retryAfterSeconds" in result ? result.retryAfterSeconds : undefined);

  const identifier = channel === "email" ? normaliseEmail(raw) : normalisePhone(raw);
  const res = to(cfg.appUrl, withQuery("/sign-in/verify", { lang }));
  setShortCookie(res, OTP_COOKIE, sealValue({ channel, identifier }, cfg.sessionSecret, "otp", nowSeconds() + OTP_COOKIE_SECONDS), OTP_COOKIE_SECONDS, "/", cfg);
  return res;
}
