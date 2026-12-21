import { NextResponse, type NextRequest } from "next/server";
import { enquiryConfig, requestIp } from "../../../../../lib/config";
import { ENQUIRY_COOKIE, ENQUIRY_SECONDS, isDraft } from "../../../../../lib/enquiry-draft";
import { sameOrigin, to, withQuery } from "../../../../../lib/http";
import { readCappedForm } from "../../../../../lib/read-capped";
import { parseLang } from "../../../../../lib/messages";
import { otpService } from "../../../../../lib/services";
import { nowSeconds, setShortCookie } from "../../../../../lib/session-server";
import { openValue, sealValue } from "../../../../../lib/signed";

// "Send the code again". The same bot check and the same limits as the first request apply (the OTP service is the same).
export async function POST(req: NextRequest): Promise<NextResponse> {
  let cfg;
  try {
    cfg = enquiryConfig();
  } catch {
    return new NextResponse("Enquiries are not set up on this server.", { status: 503 });
  }
  if (!sameOrigin(req.headers, cfg.appUrl)) return new NextResponse(null, { status: 403 });

  const form = await readCappedForm(req);
  if (form instanceof NextResponse) return form;
  const lang = parseLang(String(form.get("lang") ?? ""));
  const now = nowSeconds();
  const draft = openValue<unknown>(req.cookies.get(ENQUIRY_COOKIE)?.value, cfg.sessionSecret, "enquiry", now);
  if (!isDraft(draft)) return to(cfg.appUrl, withQuery("/enquire", { lang }));
  const back = (resend: string, wait?: number): NextResponse => to(cfg.appUrl, withQuery("/enquire/verify", { resend, wait, lang }));

  let result;
  try {
    result = await otpService(cfg).requestOtp({ channel: draft.channel, identifier: draft.contact, ip: requestIp(req.headers, cfg.trustedHops), captchaToken: String(form.get("cf-turnstile-response") ?? "") });
  } catch {
    return back("unavailable");
  }
  if (!result.ok) return back(result.reason === "invalid_identifier" ? "unavailable" : result.reason, "retryAfterSeconds" in result ? result.retryAfterSeconds : undefined);
  const res = back("sent");
  setShortCookie(res, ENQUIRY_COOKIE, sealValue(draft, cfg.sessionSecret, "enquiry", now + ENQUIRY_SECONDS), ENQUIRY_SECONDS, "/", cfg);
  return res;
}
