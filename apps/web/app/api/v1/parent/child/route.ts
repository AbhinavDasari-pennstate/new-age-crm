import { normalisePhone } from "@newage/core/auth";
import { parseDob } from "@newage/core/enquiry";
import type { ChildDraft } from "@newage/core/parent";
import { NextResponse, type NextRequest } from "next/server";
import { enquiryConfig } from "../../../../../lib/config";
import { sameOrigin, to, withQuery } from "../../../../../lib/http";
import { readCappedForm } from "../../../../../lib/read-capped";
import { parseLang } from "../../../../../lib/messages";
import { CHILD_ERRORS } from "../../../../../lib/parent-copy";
import { PARENT_CONSENT_COOKIE, PARENT_SECONDS, PURPOSE_PARENT_CONSENT, readConsent, readParent, type TypedChild } from "../../../../../lib/parent-flow";
import { parentService } from "../../../../../lib/services";
import { nowSeconds, setShortCookie } from "../../../../../lib/session-server";
import { sealValue } from "../../../../../lib/signed";
import { isState } from "../../../../../lib/states";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clean = (v: FormDataEntryValue | null, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

// Step 5, the last: the child's details. This is the first time anything about the child reaches the server's database, and it
// does so in one call that also holds the parent's verified consent and contact. A refusal at any earlier step means no child
// exists anywhere. When the call refuses, what was typed waits in the sealed cookie so the form is not emptied.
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
  const get = (n: string): string | undefined => req.cookies.get(n)?.value;
  const parent = readParent(get);
  if (!parent) return to(cfg.appUrl, withQuery("/parent/start", { lang }));
  const consent = readConsent(get, parent.session.sub);
  if (!consent) return to(cfg.appUrl, withQuery("/parent/consent", { lang }));

  const state = clean(form.get("state"), 100);
  const programme = clean(form.get("programme"), 40);
  const wantsChild = consent.purposes.includes("contact_child_directly");
  const typed: TypedChild = {
    firstName: clean(form.get("first_name"), 100), lastName: clean(form.get("last_name"), 100), state, programmeId: programme,
    dob: [clean(form.get("dob_day"), 2), clean(form.get("dob_month"), 2), clean(form.get("dob_year"), 4)].join("-"), childPhone: wantsChild ? clean(form.get("child_phone"), 20) : "",
  };
  const back = (error: string): NextResponse => {
    const res = to(cfg.appUrl, withQuery("/parent/child", { error, lang }));
    setShortCookie(res, PARENT_CONSENT_COOKIE, sealValue({ ...consent, typed }, cfg.sessionSecret, PURPOSE_PARENT_CONSENT, nowSeconds() + PARENT_SECONDS), PARENT_SECONDS, "/", cfg);
    return res;
  };

  const dob = parseDob(clean(form.get("dob_day"), 2), clean(form.get("dob_month"), 2), clean(form.get("dob_year"), 4));
  if (!dob) return back("bad_dob");
  const phone = wantsChild && typed.childPhone ? normalisePhone(typed.childPhone) : null;
  if (wantsChild && !phone) return back("child_phone");
  const draft: ChildDraft = {
    firstName: typed.firstName, lastName: typed.lastName, state: isState(state) ? state : "", programmeId: UUID.test(programme) ? programme : null, dob,
    relation: consent.relation, purposes: consent.purposes, childPhone: phone, noticeId: consent.noticeId, linkRef: parent.contact.linkRef,
  };
  let result;
  try {
    result = await (await parentService(cfg)).addChild(parent.session.sub, { channel: parent.contact.channel, contact: parent.contact.contact }, draft);
  } catch {
    return back("unavailable");
  }
  if (result.ok) {
    const res = to(cfg.appUrl, withQuery("/account", { added: result.leadId, lang }));
    setShortCookie(res, PARENT_CONSENT_COOKIE, "", 0, "/", cfg);
    return res;
  }
  switch (result.reason) {
    case "notice_changed":
      return to(cfg.appUrl, withQuery("/parent/consent", { error: "notice_changed", lang }));
    case "counselling_required":
    case "bad_purposes":
    case "bad_relation":
      return to(cfg.appUrl, withQuery("/parent/consent", { error: result.reason, lang }));
    case "not_verified":
      return to(cfg.appUrl, withQuery("/parent/identify", { lang }));
    case "closed":
      return to(cfg.appUrl, withQuery("/parent/start", { lang }));
    default:
      return back(result.reason in CHILD_ERRORS ? result.reason : "unavailable");
  }
}
