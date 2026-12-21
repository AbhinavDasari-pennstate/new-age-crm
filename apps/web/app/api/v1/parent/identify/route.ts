import { parseDob } from "@newage/core/enquiry";
import { NextResponse, type NextRequest } from "next/server";
import { enquiryConfig } from "../../../../../lib/config";
import { sameOrigin, to, withQuery } from "../../../../../lib/http";
import { readCappedForm } from "../../../../../lib/read-capped";
import { parseLang } from "../../../../../lib/messages";
import { PURPOSE_TYPED, readParent, TYPED_COOKIE, TYPED_SECONDS } from "../../../../../lib/parent-flow";
import { parentService } from "../../../../../lib/services";
import { nowSeconds, setShortCookie } from "../../../../../lib/session-server";
import { sealValue } from "../../../../../lib/signed";

// Step 3 (the interim way): the parent's name and date of birth, with a declaration. They are checked to be an adult here and in
// the database, and only that they were checked is kept. DigiLocker is the other way (/api/v1/digilocker), off until approved.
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
  const parent = readParent((n) => req.cookies.get(n)?.value);
  if (!parent) return to(cfg.appUrl, withQuery("/parent/start", { lang }));
  // A refusal sends the parent back to the form, and what they typed waits in a sealed cookie for five minutes so it is not emptied.
  const name = String(form.get("name") ?? "").slice(0, 200);
  const back = (error: string): NextResponse => {
    const res = to(cfg.appUrl, withQuery("/parent/identify", { error, lang }));
    setShortCookie(res, TYPED_COOKIE, sealValue({ name }, cfg.sessionSecret, PURPOSE_TYPED, nowSeconds() + TYPED_SECONDS), TYPED_SECONDS, "/parent/identify", cfg);
    return res;
  };

  if (form.get("declaration") !== "yes") return back("declaration");
  const dob = parseDob(String(form.get("dob_day") ?? ""), String(form.get("dob_month") ?? ""), String(form.get("dob_year") ?? ""));
  if (!dob) return back("invalid");
  let result;
  try {
    result = await (await parentService(cfg)).declare(parent.session.sub, { name, dob });
  } catch {
    return back("unavailable");
  }
  if (result.ok) return to(cfg.appUrl, withQuery("/parent/consent", { lang }));
  if (result.reason === "closed") return to(cfg.appUrl, withQuery("/parent/start", { lang }));
  return back(result.reason === "not_ready" ? "unavailable" : result.reason);
}
