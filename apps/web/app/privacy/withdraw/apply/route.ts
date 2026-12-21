import { postgrestDeniedSink, withAccessDeniedAudit } from "@newage/core/audit";
import { ApiError } from "@newage/core/auth";
import { isEnquiryRef, isWithdrawPurpose, verifyWithdrawToken } from "@newage/core/privacy";
import { NextResponse, type NextRequest } from "next/server";
import { baseConfig, otpConfig } from "../../../../lib/config";
import { sameOrigin, to, withQuery } from "../../../../lib/http";
import { readCappedForm } from "../../../../lib/read-capped";
import { parseLang } from "../../../../lib/messages";
import { serviceCall } from "../../../../lib/privacy-server";

// The one tap. No sign-in: the signature in the link is the proof, and it can only stop marketing (a person who got the message can stop
// the next one; nobody can use it to read or change anything). The server writes the withdrawal to the consent ledger through the
// service-role function, for the whole person (a duplicate profile merged into theirs included). A wrong signature, or a post from another
// site, is a 403, which the layer around the handler reports as an access_denied event.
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
    const get = (k: string): string => String(form.get(k) ?? "");
    const ref = get("ref");
    const purpose = get("purpose");
    const token = get("t");
    const lang = parseLang(get("lang"));
    if (!isEnquiryRef(ref) || !isWithdrawPurpose(purpose) || !verifyWithdrawToken(cfg.sessionSecret, ref, purpose, token)) return new NextResponse(null, { status: 403 });
    const back = (status: string): Response => to(cfg.appUrl, withQuery("/privacy/withdraw", { ref, purpose, t: token, lang, status }));
    try {
      const out = await serviceCall<{ status?: string } | null>(otpConfig(), "svc_withdraw_by_link", { p_enquiry_ref: ref, p_purpose: purpose });
      // An unknown reference answers like one that never agreed: the page says nothing about which profiles exist.
      return back(out?.status === "withdrawn" ? "withdrawn" : out?.status === "not_given" || out?.status === "unknown" ? "not_given" : "failed");
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      return back("failed");
    }
  };
  return withAccessDeniedAudit(handle, postgrestDeniedSink({ baseUrl: `${cfg.supabaseUrl.replace(/\/$/, "")}/rest/v1`, anonKey: cfg.anonKey }), { trustedHops: cfg.trustedHops })(req);
}
