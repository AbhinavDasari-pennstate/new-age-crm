import { PARENT_PURPOSES, type ParentPurpose } from "@newage/core/parent";
import { NextResponse, type NextRequest } from "next/server";
import { enquiryConfig } from "../../../../../lib/config";
import { sameOrigin, to, withQuery } from "../../../../../lib/http";
import { readCappedForm } from "../../../../../lib/read-capped";
import { parseLang } from "../../../../../lib/messages";
import { PARENT_CONSENT_COOKIE, PARENT_SECONDS, PURPOSE_PARENT_CONSENT, readParent, type ParentConsent } from "../../../../../lib/parent-flow";
import { nowSeconds, setShortCookie } from "../../../../../lib/session-server";
import { sealValue } from "../../../../../lib/signed";

// Step 4: what the parent agrees to, for this one child. NOTHING is written to the database here: the choices wait in a sealed
// cookie until the child's details arrive, and the child, the contact and this consent are then written together in one call.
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
  const back = (error: string): NextResponse => to(cfg.appUrl, withQuery("/parent/consent", { error, lang }));

  const purposes = [...new Set(form.getAll("purpose").map(String))];
  if (purposes.some((p) => !PARENT_PURPOSES.includes(p as ParentPurpose))) return back("bad_purposes");
  if (!purposes.includes("counselling_contact")) return back("counselling_required");
  const relation = String(form.get("relation") ?? "");
  if (relation !== "parent" && relation !== "legal_guardian") return back("bad_relation");
  const noticeId = String(form.get("notice_id") ?? "").slice(0, 40);
  if (!/^[0-9a-f-]{36}$/i.test(noticeId)) return back("bad_purposes");
  const keep: ParentConsent = { sub: parent.session.sub, noticeId, purposes: purposes as ParentPurpose[], relation };
  const res = to(cfg.appUrl, withQuery("/parent/child", { lang }));
  setShortCookie(res, PARENT_CONSENT_COOKIE, sealValue(keep, cfg.sessionSecret, PURPOSE_PARENT_CONSENT, nowSeconds() + PARENT_SECONDS), PARENT_SECONDS, "/", cfg);
  return res;
}
