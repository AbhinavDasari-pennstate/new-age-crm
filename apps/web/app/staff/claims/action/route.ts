import { openSession, rpc } from "@newage/core/auth";
import { NextResponse, type NextRequest } from "next/server";
import { baseConfig } from "../../../../lib/config";
import { sameOrigin, to } from "../../../../lib/http";
import { readCappedForm } from "../../../../lib/read-capped";
import { checkErrorCode, checkOutcome, parseCheckAction } from "../../../../lib/identity-checks";
import { nowSeconds, SESSION_COOKIE } from "../../../../lib/session-server";

// Record, approve or reject an identity check. The database decides who may (a counsellor records, a team lead approves, never
// the same person, second factor required) and writes the audit row for every step; this checks the shape of the form.
export async function POST(req: NextRequest): Promise<NextResponse> {
  let cfg;
  try {
    cfg = baseConfig();
  } catch {
    return new NextResponse("Sign-in is not set up on this server.", { status: 503 });
  }
  if (!sameOrigin(req.headers, cfg.appUrl)) return new NextResponse(null, { status: 403 });
  const opened = openSession(req.cookies.get(SESSION_COOKIE)?.value ?? "", cfg.sessionSecret, nowSeconds());
  if (!opened.ok || opened.session.kind !== "staff") return to(cfg.appUrl, "/staff/sign-in");

  const form = await readCappedForm(req);
  if (form instanceof NextResponse) return form;
  const action = parseCheckAction(form);
  if ("error" in action) return to(cfg.appUrl, "/staff/claims?error=bad_input");
  try {
    const answer = await rpc<{ status?: unknown } | null>({ baseUrl: cfg.supabaseUrl, apiKey: cfg.anonKey, token: opened.session.accessToken }, action.fn, action.args);
    return to(cfg.appUrl, `/staff/claims?${checkOutcome(answer, action.done)}`);
  } catch (e) {
    return to(cfg.appUrl, `/staff/claims?error=${checkErrorCode(e)}`);
  }
}
