import type { OtpChannel } from "@newage/core/auth";
import { NextResponse, type NextRequest } from "next/server";
import { otpConfig, requestIp } from "../../../../../../lib/config";
import { parseLang } from "../../../../../../lib/messages";
import { sameOrigin, to, withQuery } from "../../../../../../lib/http";
import { readCappedForm } from "../../../../../../lib/read-capped";
import { otpService } from "../../../../../../lib/services";
import { nowSeconds, OTP_COOKIE, OTP_COOKIE_SECONDS, setShortCookie } from "../../../../../../lib/session-server";
import { openValue, sealValue } from "../../../../../../lib/signed";

// "Send the code again" on the code page. It goes through the same service as the first request, so the same bot
// check and the same limits apply (the cooldown between codes, the hourly and daily caps); only the number or
// address comes from the pending sign-in cookie instead of the form.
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
  const back = (resend: string, wait?: number): NextResponse => to(cfg.appUrl, withQuery("/sign-in/verify", { resend, wait, lang }));

  let result;
  try {
    result = await otpService(cfg).requestOtp({ channel: who.channel, identifier: who.identifier, ip: requestIp(req.headers, cfg.trustedHops), captchaToken: String(form.get("cf-turnstile-response") ?? "") });
  } catch {
    return back("unavailable");
  }
  if (!result.ok) return back(result.reason === "invalid_identifier" ? "unavailable" : result.reason, "retryAfterSeconds" in result ? result.retryAfterSeconds : undefined);

  const res = back("sent");
  setShortCookie(res, OTP_COOKIE, sealValue(who, cfg.sessionSecret, "otp", now + OTP_COOKIE_SECONDS), OTP_COOKIE_SECONDS, "/", cfg);
  return res;
}
