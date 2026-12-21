import { ApiError, openSession, rpc } from "@newage/core/auth";
import { postgrestDeniedSink, withAccessDeniedAudit } from "@newage/core/audit";
import { NextResponse, type NextRequest } from "next/server";
import { baseConfig } from "../../../../../../lib/config";
import { sameOrigin, to, withQuery } from "../../../../../../lib/http";
import { readCappedForm } from "../../../../../../lib/read-capped";
import { parseLang } from "../../../../../../lib/messages";
import { nowSeconds, SESSION_COOKIE } from "../../../../../../lib/session-server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A person who has turned 18 agrees for themselves, after the handover ended what their parent agreed for them. One call by
// the person: the database checks that the profile is theirs, that they are an adult, and that the notice is the current one.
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
    const noticeId = String(form.get("notice_id") ?? "");
    const purposes = [...new Set(form.getAll("purpose").map(String))];
    const back = (give: string): Response => to(cfg.appUrl, withQuery("/account", { give, lang }));
    if (!UUID.test(leadId) || !UUID.test(noticeId) || purposes.length === 0 || purposes.some((p) => !/^[a-z_]{3,40}$/.test(p))) return back("failed");
    try {
      const out = await rpc<{ status?: string } | null>({ baseUrl: cfg.supabaseUrl, apiKey: cfg.anonKey, token: opened.session.accessToken }, "give_consent", { p_lead_id: leadId, p_notice_id: noticeId, p_purposes: purposes });
      return back(out?.status === "given" ? "done" : "failed");
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      return back("failed");
    }
  };
  return withAccessDeniedAudit(handle, postgrestDeniedSink({ baseUrl: `${cfg.supabaseUrl.replace(/\/$/, "")}/rest/v1`, anonKey: cfg.anonKey }), { trustedHops: cfg.trustedHops })(req);
}
