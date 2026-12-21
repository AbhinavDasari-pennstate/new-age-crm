import { normaliseEmail, normalisePhone } from "@newage/core/auth";
import { NextResponse, type NextRequest } from "next/server";
import { otpConfig } from "../../../../../../lib/config";
import { parseLang } from "../../../../../../lib/messages";
import { sameOrigin, to, withQuery } from "../../../../../../lib/http";
import { readCappedForm } from "../../../../../../lib/read-capped";
import { otpService } from "../../../../../../lib/services";
import { requestIp } from "../../../../../../lib/config";
import { nowSeconds, OTP_COOKIE, OTP_COOKIE_SECONDS, setShortCookie, TYPED_COOKIE } from "../../../../../../lib/session-server";
import { sealValue } from "../../../../../../lib/signed";

const TYPED_SECONDS = 120;
const TYPED_MAX = 80;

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
  const channel = form.get("channel") === "email" ? "email" : "sms";
  const raw = String(form.get("identifier") ?? "");
  const lang = parseLang(String(form.get("lang") ?? ""));
  // A refusal goes back to the form with what was typed, in a sealed cookie (never in the address), so the field is not emptied.
  const back = (error: string, wait?: number): NextResponse => {
    const res = to(cfg.appUrl, withQuery("/sign-in", { error, wait, lang, by: channel === "email" ? "email" : undefined }));
    setShortCookie(res, TYPED_COOKIE, sealValue({ v: raw.slice(0, TYPED_MAX), channel }, cfg.sessionSecret, "typed", nowSeconds() + TYPED_SECONDS), TYPED_SECONDS, "/sign-in", cfg);
    return res;
  };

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
  setShortCookie(res, TYPED_COOKIE, "", 0, "/sign-in", cfg);
  return res;
}
