import { ApiError, openSession, rpc } from "@newage/core/auth";
import { postgrestDeniedSink, withAccessDeniedAudit } from "@newage/core/audit";
import { NextResponse, type NextRequest } from "next/server";
import { baseConfig } from "../../../../../../lib/config";
import { sameOrigin, to, withQuery } from "../../../../../../lib/http";
import { readCappedForm } from "../../../../../../lib/read-capped";
import { parseLang } from "../../../../../../lib/messages";
import { nowSeconds, SESSION_COOKIE } from "../../../../../../lib/session-server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// "Withdraw this consent" (D4: as easy as giving it). One call by the person who gave it; the database writes a new row in
// the consent ledger and decides whether this person may. A post from another site is a 403, which the layer around the
// handler reports as an access_denied event (blueprint 4.5 item 10).
export async function POST(req: NextRequest): Promise<Response> {
  let cfg;
  try {
    cfg = baseConfig();
  } catch {
    return new NextResponse("Sign-in is not set up on this server.", { status: 503 });
  }
  const handle = async (r: Request): Promise<Response> => {
    if (!sameOrigin(r.headers, cfg.appUrl)) return new NextResponse(null, { status: 403 });
    const form = await readCappedForm(r);
    if (form instanceof NextResponse) return form;
    const lang = parseLang(String(form.get("lang") ?? ""));
    const cookie = (r as NextRequest).cookies.get(SESSION_COOKIE)?.value;
    const opened = cookie ? openSession(cookie, cfg.sessionSecret, nowSeconds()) : null;
    if (!opened?.ok || opened.session.kind !== "applicant") return to(cfg.appUrl, withQuery("/sign-in", { lang }));
    const leadId = String(form.get("lead_id") ?? "");
    const purpose = String(form.get("purpose") ?? "");
    // The Privacy and Consent page withdraws through this same route and asks to come back to itself.
    const home = String(form.get("next") ?? "") === "privacy" ? "/account/privacy" : "/account";
    const child = String(form.get("child") ?? "");
    const back = (withdraw: string): Response => to(cfg.appUrl, withQuery(home, { withdraw, lang, child: UUID.test(child) ? child : undefined }));
    if (!UUID.test(leadId) || !/^[a-z_]{3,40}$/.test(purpose)) return back("failed");
    try {
      const r2 = await rpc<{ status?: string } | null>({ baseUrl: cfg.supabaseUrl, apiKey: cfg.anonKey, token: opened.session.accessToken }, "withdraw_consent", { p_lead_id: leadId, p_purpose: purpose });
      return back(r2?.status === "withdrawn" ? "done" : r2?.status === "not_given" ? "not_given" : r2?.status === "denied" ? "denied" : "failed");
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      return back("failed");
    }
  };
  return withAccessDeniedAudit(handle, postgrestDeniedSink({ baseUrl: `${cfg.supabaseUrl.replace(/\/$/, "")}/rest/v1`, anonKey: cfg.anonKey }), { trustedHops: cfg.trustedHops })(req);
}
