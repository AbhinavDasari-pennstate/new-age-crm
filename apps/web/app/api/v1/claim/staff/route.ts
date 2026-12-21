import { openSession } from "@newage/core/auth";
import { NextResponse, type NextRequest } from "next/server";
import { otpConfig } from "../../../../../lib/config";
import { sameOrigin, to, withQuery } from "../../../../../lib/http";
import { readCappedForm } from "../../../../../lib/read-capped";
import { parseLang } from "../../../../../lib/messages";
import { claimService } from "../../../../../lib/services";
import { nowSeconds, SESSION_COOKIE } from "../../../../../lib/session-server";

// Step 3 without DigiLocker: the student asks for a staff check. A counsellor records that they looked at an identity document
// (which kind, and how: never the number) and a team lead approves. Nothing moves until both have.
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
  const raw = req.cookies.get(SESSION_COOKIE)?.value;
  const opened = raw ? openSession(raw, cfg.sessionSecret, nowSeconds()) : null;
  if (!opened?.ok || opened.session.kind !== "applicant") return to(cfg.appUrl, withQuery("/claim", { lang }));
  try {
    const r = await claimService(cfg).requestStaffCheck(opened.session.sub);
    return to(cfg.appUrl, withQuery(r === "requested" ? "/account" : "/claim/identify", { lang, error: r === "requested" ? undefined : "nomatch" }));
  } catch {
    return to(cfg.appUrl, withQuery("/claim/identify", { error: "unavailable", lang }));
  }
}
