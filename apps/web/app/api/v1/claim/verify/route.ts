import { NextResponse, type NextRequest } from "next/server";
import { enquiryConfig } from "../../../../../lib/config";
import { sameOrigin, to, withQuery } from "../../../../../lib/http";
import { readCappedForm } from "../../../../../lib/read-capped";
import { parseLang } from "../../../../../lib/messages";
import { CLAIM_COOKIE, isClaimKeep, PURPOSE_CLAIM, PURPOSE_TYPED, TYPED_COOKIE, TYPED_SECONDS } from "../../../../../lib/parent-flow";
import { contactProtector } from "../../../../../lib/contact-crypto";
import { claimService } from "../../../../../lib/services";
import { newSessionData, nowSeconds, setSession, setShortCookie } from "../../../../../lib/session-server";
import { openValue, sealValue } from "../../../../../lib/signed";

// Step 2: the code on the student's own contact. Only now are the reference and the date of birth looked up. A wrong pair is
// audited and counted by the database (five an hour); a pair that is right makes this account the claimant. It moves nothing:
// ownership moves only with a DigiLocker match or a staff approval. Every refusal looks the same, so the page never says whose
// profile a reference belongs to.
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
  const keep = openValue<unknown>(req.cookies.get(CLAIM_COOKIE)?.value, cfg.sessionSecret, PURPOSE_CLAIM, now);
  if (!isClaimKeep(keep)) return to(cfg.appUrl, withQuery("/claim", { lang }));
  const clear = (res: NextResponse): NextResponse => {
    setShortCookie(res, CLAIM_COOKIE, "", 0, "/", cfg);
    return res;
  };
  const back = (error: string, wait?: number): NextResponse => to(cfg.appUrl, withQuery("/claim/verify", { error, wait, lang }));
  const code = String(form.get("code") ?? "").replace(/\s+/g, "");
  if (!/^\d{4,8}$/.test(code)) return back("invalid");

  let result;
  try {
    result = await claimService(cfg, await contactProtector(cfg)).complete({ channel: keep.channel, contact: keep.contact, code, enquiryRef: keep.ref, dob: keep.dob });
  } catch {
    return back("unavailable");
  }
  if (result.ok) {
    const res = to(cfg.appUrl, withQuery("/claim/identify", { lang }));
    setSession(res, newSessionData("applicant", result.session, now, { lang }), cfg);
    return clear(res);
  }
  if (result.reason === "invalid") return back("invalid");
  if (result.reason === "locked") return back("locked", result.retryAfterSeconds);
  // A refusal looks the same whatever the reason. The reference that was typed waits in a sealed cookie so the form is not emptied.
  const res = clear(to(cfg.appUrl, withQuery("/claim", { error: result.reason === "rate_limited" ? "rate_limited" : "nomatch", lang })));
  setShortCookie(res, TYPED_COOKIE, sealValue({ ref: keep.ref }, cfg.sessionSecret, PURPOSE_TYPED, now + TYPED_SECONDS), TYPED_SECONDS, "/claim", cfg);
  return res;
}
