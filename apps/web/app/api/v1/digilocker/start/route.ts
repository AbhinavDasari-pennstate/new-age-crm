import { randomBytes } from "node:crypto";
import { openSession } from "@newage/core/auth";
import { NextResponse, type NextRequest } from "next/server";
import { enquiryConfig } from "../../../../../lib/config";
import { startDocumentFetch } from "../../../../../lib/digilocker-documents";
import { sameOrigin, to, withQuery } from "../../../../../lib/http";
import { readCappedForm } from "../../../../../lib/read-capped";
import { parseLang } from "../../../../../lib/messages";
import { DIGILOCKER_COOKIE, PURPOSE_DIGILOCKER } from "../../../../../lib/parent-flow";
import { digiLocker } from "../../../../../lib/services";
import { nowSeconds, setShortCookie, SESSION_COOKIE } from "../../../../../lib/session-server";
import { sealValue } from "../../../../../lib/signed";

// Sends the signed-in person to DigiLocker to approve sharing their name and date of birth. NOT VERIFIED against the real
// service (no partner approval exists): it works only when DIGILOCKER_BASE_URL and DIGILOCKER_CLIENT_ID are set, and the
// database also refuses the method while no approval reference is recorded. The state travels in a sealed cookie bound to the
// account, so the way back (callback) accepts only a person who started it.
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
  // A document fetch has its own checks and its own way back (lib/digilocker-documents.ts).
  if (form.get("for") === "documents") return startDocumentFetch(req, cfg, form, lang);
  const kind = form.get("for") === "claim" ? "claim" : "parent";
  const here = kind === "claim" ? "/claim/identify" : "/parent/identify";
  const raw = req.cookies.get(SESSION_COOKIE)?.value;
  const opened = raw ? openSession(raw, cfg.sessionSecret, nowSeconds()) : null;
  if (!opened?.ok || opened.session.kind !== "applicant") return to(cfg.appUrl, withQuery(kind === "claim" ? "/claim" : "/parent/start", { lang }));
  const dl = digiLocker(cfg);
  if (!dl.configured) return to(cfg.appUrl, withQuery(here, { error: "method_unavailable", lang }));
  const state = randomBytes(16).toString("hex");
  const res = NextResponse.redirect(dl.authorizeUrl(state), 303);
  setShortCookie(res, DIGILOCKER_COOKIE, sealValue({ kind, state, sub: opened.session.sub, lang }, cfg.sessionSecret, PURPOSE_DIGILOCKER, nowSeconds() + 600), 600, "/", cfg);
  return res;
}
