import { NextResponse, type NextRequest } from "next/server";
import { enquiryConfig } from "../../../../../lib/config";
import { sameOrigin, to, withQuery } from "../../../../../lib/http";
import { readCappedForm } from "../../../../../lib/read-capped";
import { parseLang } from "../../../../../lib/messages";
import { isParentKeep, PARENT_CONTACT_COOKIE, PARENT_CONTACT_SECONDS, PARENT_COOKIE, PURPOSE_PARENT, PURPOSE_PARENT_CONTACT, type ParentContact } from "../../../../../lib/parent-flow";
import { parentService } from "../../../../../lib/services";
import { newSessionData, nowSeconds, setSession, setShortCookie } from "../../../../../lib/session-server";
import { openValue, sealValue } from "../../../../../lib/signed";

// Step 2: the code. It proves the parent controls the contact; only then is an account made (and only an account: no child, no
// profile). A contact that already belongs to an adult's enquiry, to staff, or to a student's profile gets no session.
export async function POST(req: NextRequest): Promise<NextResponse> {
  let cfg;
  try {
    cfg = enquiryConfig();
  } catch {
    return new NextResponse("This is not set up on this server.", { status: 503 });
  }
  if (!sameOrigin(req.headers, cfg.appUrl)) return new NextResponse(null, { status: 403 });

  const form = await readCappedForm(req);
  if (form instanceof NextResponse) return form;
  const lang = parseLang(String(form.get("lang") ?? ""));
  const now = nowSeconds();
  const keep = openValue<unknown>(req.cookies.get(PARENT_COOKIE)?.value, cfg.sessionSecret, PURPOSE_PARENT, now);
  if (!isParentKeep(keep)) return to(cfg.appUrl, withQuery("/parent/start", { lang }));
  const startAgain = withQuery("/parent/start", { lang, r: keep.linkRef ?? undefined, p: keep.hint ?? undefined });
  const clear = (res: NextResponse): NextResponse => {
    setShortCookie(res, PARENT_COOKIE, "", 0, "/", cfg);
    return res;
  };
  const back = (error: string, wait?: number): NextResponse => to(cfg.appUrl, withQuery("/parent/verify", { error, wait, lang }));

  const code = String(form.get("code") ?? "").replace(/\s+/g, "");
  if (!/^\d{4,8}$/.test(code)) return back("invalid");
  let result;
  try {
    result = await (await parentService(cfg)).complete({ channel: keep.channel, contact: keep.contact, code });
  } catch {
    return back("unavailable");
  }
  if (!result.ok) {
    if (result.reason === "invalid") return back("invalid");
    if (result.reason === "locked") return back("locked", result.retryAfterSeconds);
    if (result.reason === "taken") return clear(to(cfg.appUrl, withQuery("/parent/start", { error: "taken", lang })));
    return clear(to(cfg.appUrl, startAgain));
  }
  const contact: ParentContact = { sub: result.session.userId, channel: keep.channel, contact: keep.contact, linkRef: keep.linkRef };
  const res = to(cfg.appUrl, withQuery(result.verified ? "/parent/consent" : "/parent/identify", { lang }));
  setSession(res, newSessionData("applicant", result.session, now, { lang }), cfg);
  setShortCookie(res, PARENT_CONTACT_COOKIE, sealValue(contact, cfg.sessionSecret, PURPOSE_PARENT_CONTACT, now + PARENT_CONTACT_SECONDS), PARENT_CONTACT_SECONDS, "/", cfg);
  return clear(res);
}
