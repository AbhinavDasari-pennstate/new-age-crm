import { normaliseEmail, normalisePhone } from "@newage/core/auth";
import { parseDob } from "@newage/core/enquiry";
import { ClaimService } from "@newage/core/parent";
import { NextResponse, type NextRequest } from "next/server";
import { otpConfig, requestIp } from "../../../../../lib/config";
import { sameOrigin, to, withQuery } from "../../../../../lib/http";
import { readCappedForm } from "../../../../../lib/read-capped";
import { parseLang } from "../../../../../lib/messages";
import { CLAIM_COOKIE, PARENT_SECONDS, PURPOSE_CLAIM, type ClaimKeep } from "../../../../../lib/parent-flow";
import { claimService } from "../../../../../lib/services";
import { nowSeconds, setShortCookie } from "../../../../../lib/session-server";
import { sealValue } from "../../../../../lib/signed";

// The student's claim at 18, step 1: the reference and date of birth on the profile, and the student's OWN contact. A code goes to
// that contact. Nothing is looked up yet and nothing moves: a code proves a contact, not a right to a profile.
export async function POST(req: NextRequest): Promise<NextResponse> {
  let cfg;
  try {
    cfg = otpConfig();
  } catch {
    return new NextResponse("This is not set up on this server.", { status: 503 });
  }
  if (!sameOrigin(req.headers, cfg.appUrl)) return new NextResponse(null, { status: 403 });
  const form = await readCappedForm(req);
  if (form instanceof NextResponse) return form;
  const lang = parseLang(String(form.get("lang") ?? ""));
  const back = (error: string, wait?: number): NextResponse => to(cfg.appUrl, withQuery("/claim", { error, wait, lang }));

  const ref = String(form.get("reference") ?? "").trim().toUpperCase().slice(0, 40);
  const dob = parseDob(String(form.get("dob_day") ?? ""), String(form.get("dob_month") ?? ""), String(form.get("dob_year") ?? ""));
  if (!/^[A-Z0-9-]{4,40}$/.test(ref) || !dob) return back("invalid");
  if (ClaimService.dobProblem(dob) !== null) return back("not_adult");
  const raw = String(form.get("identifier") ?? "").replace(/\s+/g, " ").trim().slice(0, 254);
  const channel = raw.includes("@") ? "email" : "sms";
  const contact = (channel === "email" ? normaliseEmail(raw) : normalisePhone(raw)) ?? "";
  if (!contact) return back("invalid_identifier");

  let result;
  try {
    result = await claimService(cfg).start({ channel, contact, ip: requestIp(req.headers, cfg.trustedHops), captchaToken: String(form.get("cf-turnstile-response") ?? "") });
  } catch {
    return back("unavailable");
  }
  if (!result.ok) return back(result.reason, "retryAfterSeconds" in result ? result.retryAfterSeconds : undefined);
  const keep: ClaimKeep = { channel, contact, ref, dob };
  const res = to(cfg.appUrl, withQuery("/claim/verify", { lang }));
  setShortCookie(res, CLAIM_COOKIE, sealValue(keep, cfg.sessionSecret, PURPOSE_CLAIM, nowSeconds() + PARENT_SECONDS), PARENT_SECONDS, "/", cfg);
  return res;
}
