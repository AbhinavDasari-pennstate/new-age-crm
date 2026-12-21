import { normaliseEmail, normalisePhone } from "@newage/core/auth";
import { NextResponse, type NextRequest } from "next/server";
import { enquiryConfig, requestIp } from "../../../../../lib/config";
import { sameOrigin, to, withQuery } from "../../../../../lib/http";
import { readCappedForm } from "../../../../../lib/read-capped";
import { parseLang } from "../../../../../lib/messages";
import { hintOf, linkRefOf, PARENT_COOKIE, PARENT_SECONDS, PURPOSE_PARENT, type ParentKeep } from "../../../../../lib/parent-flow";
import { parentService } from "../../../../../lib/services";
import { nowSeconds, setShortCookie } from "../../../../../lib/session-server";
import { sealValue } from "../../../../../lib/signed";

// Step 1 of the parent-led start (blueprint 7.0 step 5): a parent opened the link their child shared and asks for a code.
// The path must be open (a recorded sign-off); closed, it sends no code and writes nothing. Nothing about a child is asked
// or stored here. The link's random part and the programme hint travel on in a sealed cookie to the code step.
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
  const linkRef = linkRefOf(String(form.get("r") ?? ""));
  const hint = hintOf(String(form.get("p") ?? ""));
  const raw = String(form.get("identifier") ?? "").replace(/\s+/g, " ").trim().slice(0, 254);
  const channel = raw.includes("@") ? "email" : "sms";
  const contact = (channel === "email" ? normaliseEmail(raw) : normalisePhone(raw)) ?? "";
  const back = (error: string, wait?: number): NextResponse => to(cfg.appUrl, withQuery("/parent/start", { error, wait, lang, r: linkRef ?? undefined, p: hint ?? undefined }));
  if (!contact) return back("invalid_identifier");

  let result;
  try {
    result = await (await parentService(cfg)).start({ channel, contact, linkRef, programmeHint: hint, ip: requestIp(req.headers, cfg.trustedHops), captchaToken: String(form.get("cf-turnstile-response") ?? "") });
  } catch {
    return back("unavailable");
  }
  if (!result.ok) {
    if (result.reason === "closed") return to(cfg.appUrl, withQuery("/parent/start", { lang, r: linkRef ?? undefined, p: hint ?? undefined }));
    return back(result.reason, "retryAfterSeconds" in result ? result.retryAfterSeconds : undefined);
  }
  const keep: ParentKeep = { channel, contact, linkRef, hint };
  const res = to(cfg.appUrl, withQuery("/parent/verify", { lang }));
  setShortCookie(res, PARENT_COOKIE, sealValue(keep, cfg.sessionSecret, PURPOSE_PARENT, nowSeconds() + PARENT_SECONDS), PARENT_SECONDS, "/", cfg);
  return res;
}
