import { NextResponse, type NextRequest } from "next/server";
import { enquiryConfig, requestIp } from "../../../../../lib/config";
import { draftFromForm, ENQUIRY_COOKIE, ENQUIRY_SECONDS } from "../../../../../lib/enquiry-draft";
import { sameOrigin, to, withQuery } from "../../../../../lib/http";
import { readCappedForm } from "../../../../../lib/read-capped";
import { parseLang } from "../../../../../lib/messages";
import { enquiryService } from "../../../../../lib/services";
import { nowSeconds, setShortCookie } from "../../../../../lib/session-server";
import { sealValue } from "../../../../../lib/signed";

// Steps 2 and 3 of the adult enquiry (blueprint 7.0): the form arrives, the checks run, a code is sent. Nothing is stored
// yet. A contact that already has an account gets exactly the same answer as a new one: whether it is taken is only decided
// after the code proves the person controls it (phone-exists.spec.ts), and then without saying whose it is.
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
  const draft = draftFromForm(form);
  const now = nowSeconds();
  const keep = (res: NextResponse): NextResponse => {
    setShortCookie(res, ENQUIRY_COOKIE, sealValue(draft, cfg.sessionSecret, "enquiry", now + ENQUIRY_SECONDS), ENQUIRY_SECONDS, "/", cfg);
    return res;
  };
  // A refusal goes back to the form. What was typed stays in a sealed cookie so the form is not emptied, except when the
  // date of birth was the problem: a date that is not an adult's is never kept.
  const back = (error: string, wait?: number): NextResponse => {
    const res = to(cfg.appUrl, withQuery("/enquire", { error, wait, lang }));
    return error === "not_adult" ? res : keep(res);
  };

  let result;
  try {
    result = await (await enquiryService(cfg)).start(draft, { ip: requestIp(req.headers, cfg.trustedHops), captchaToken: String(form.get("cf-turnstile-response") ?? "") });
  } catch {
    return back("unavailable");
  }
  if (!result.ok) return back(result.reason, "retryAfterSeconds" in result ? result.retryAfterSeconds : undefined);
  return keep(to(cfg.appUrl, withQuery("/enquire/verify", { lang })));
}
