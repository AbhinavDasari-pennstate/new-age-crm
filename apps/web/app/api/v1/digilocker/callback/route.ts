import { openSession } from "@newage/core/auth";
import { NextResponse, type NextRequest } from "next/server";
import { enquiryConfig } from "../../../../../lib/config";
import { finishDocumentFetch, type DocumentTrip } from "../../../../../lib/digilocker-documents";
import { to, withQuery } from "../../../../../lib/http";
import { parseLang } from "../../../../../lib/messages";
import { DIGILOCKER_COOKIE, PURPOSE_DIGILOCKER } from "../../../../../lib/parent-flow";
import { claimService, parentService } from "../../../../../lib/services";
import { nowSeconds, setShortCookie, SESSION_COOKIE } from "../../../../../lib/session-server";
import { openValue } from "../../../../../lib/signed";

// Where DigiLocker sends the person back. NOT VERIFIED against the real service. The state must match the sealed cookie that
// /start made for this very account; anything else is a stranger's request and gets the start page. The verified name and date
// of birth go to the database, which decides: for a parent it records that they were checked, for a student it moves the profile
// only when the name and the date match, in one transaction.
export async function GET(req: NextRequest): Promise<NextResponse> {
  let cfg;
  try {
    cfg = enquiryConfig();
  } catch {
    return new NextResponse("This is not set up on this server.", { status: 503 });
  }
  const now = nowSeconds();
  const kept = openValue<DocumentTrip & { kind?: unknown; lang?: unknown }>(req.cookies.get(DIGILOCKER_COOKIE)?.value, cfg.sessionSecret, PURPOSE_DIGILOCKER, now);
  const lang = parseLang(typeof kept?.lang === "string" ? kept.lang : "");
  if (kept?.kind === "documents") return finishDocumentFetch(req, cfg, kept, lang);
  const raw = req.cookies.get(SESSION_COOKIE)?.value;
  const opened = raw ? openSession(raw, cfg.sessionSecret, now) : null;
  const url = new URL(req.url);
  const code = url.searchParams.get("code") ?? "";
  if (!kept || !opened?.ok || opened.session.kind !== "applicant" || kept.sub !== opened.session.sub || kept.state !== url.searchParams.get("state") || (kept.kind !== "parent" && kept.kind !== "claim")) {
    return to(cfg.appUrl, withQuery("/parent/start", { lang }));
  }
  const clear = (res: NextResponse): NextResponse => {
    setShortCookie(res, DIGILOCKER_COOKIE, "", 0, "/", cfg);
    return res;
  };
  const sub = opened.session.sub;
  try {
    if (kept.kind === "parent") {
      const r = await (await parentService(cfg)).verifyWithDigiLocker(sub, code);
      return clear(to(cfg.appUrl, r.ok ? withQuery("/parent/consent", { lang }) : withQuery("/parent/identify", { error: r.reason === "closed" ? "unavailable" : r.reason, lang })));
    }
    const r = await claimService(cfg).verifyWithDigiLocker(sub, code);
    return clear(to(cfg.appUrl, r.ok ? withQuery("/account", { lang }) : withQuery("/claim/identify", { error: r.reason, lang })));
  } catch {
    return clear(to(cfg.appUrl, withQuery(kept.kind === "claim" ? "/claim/identify" : "/parent/identify", { error: "unavailable", lang })));
  }
}
