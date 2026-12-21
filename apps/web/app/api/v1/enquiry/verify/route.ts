import { NextResponse, type NextRequest } from "next/server";
import { enquiryConfig } from "../../../../../lib/config";
import { ENQUIRY_COOKIE, isDraft } from "../../../../../lib/enquiry-draft";
import { sameOrigin, to, withQuery } from "../../../../../lib/http";
import { readCappedForm } from "../../../../../lib/read-capped";
import { parseLang } from "../../../../../lib/messages";
import { enquiryService } from "../../../../../lib/services";
import { newSessionData, nowSeconds, setSession, setShortCookie } from "../../../../../lib/session-server";
import { openValue } from "../../../../../lib/signed";

// Step 3, the code. The code proves the person controls the phone or the address. Only then are the account holder, the
// profile and the consents written, in one database call. The visitor gets a session only when that call created
// something: a contact that belongs to someone else's account gets the generic screen and no session.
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
  const clear = (res: NextResponse): NextResponse => {
    setShortCookie(res, ENQUIRY_COOKIE, "", 0, "/", cfg);
    return res;
  };
  const back = (error: string, wait?: number): NextResponse => to(cfg.appUrl, withQuery("/enquire/verify", { error, wait, lang }));

  const code = String(form.get("code") ?? "").replace(/\s+/g, "");
  if (!/^\d{4,8}$/.test(code)) return back("invalid");

  let result;
  try {
    result = await (await enquiryService(cfg)).complete(draft, code);
  } catch {
    return back("unavailable");
  }
  if (result.ok) {
    const res = to(cfg.appUrl, withQuery("/account", { done: 1 }));
    setSession(res, newSessionData("applicant", result.session, now, { lang }), cfg);
    return clear(res);
  }
  switch (result.reason) {
    case "invalid":
      return back("invalid");
    case "locked":
      return back("locked", result.retryAfterSeconds);
    case "taken":
      return clear(to(cfg.appUrl, withQuery("/enquire/taken", { lang })));
    default:
      // The notice changed, the programme closed, or a rule the form already checks: back to the form, which keeps what was typed.
      return to(cfg.appUrl, withQuery("/enquire", { error: result.reason === "programme_unavailable" ? "programme" : result.reason, lang }));
  }
}
