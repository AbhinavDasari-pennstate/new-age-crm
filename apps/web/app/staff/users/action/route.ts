import { openSession, rpc } from "@newage/core/auth";
import { NextResponse, type NextRequest } from "next/server";
import { baseConfig } from "../../../../lib/config";
import { sameOrigin, to } from "../../../../lib/http";
import { readCappedForm } from "../../../../lib/read-capped";
import { nowSeconds, SESSION_COOKIE } from "../../../../lib/session-server";
import { parseUserAction, userActionErrorCode } from "../../../../lib/user-actions";

// Every change on the Users and Roles page. The database decides whether the signed-in person may do it;
// this only checks the shape of the form and turns a refusal into a sentence.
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
  const action = parseUserAction(form);
  // An empty programme choice goes back to its own form, with the role still chosen. Both values are codes this page checks.
  if ("error" in action && action.error === "programmes") return to(cfg.appUrl, `/staff/users?error=programmes&on=${String(form.get("action"))}&role=${String(form.get("role"))}`);
  if ("error" in action) return to(cfg.appUrl, "/staff/users?error=bad_input");
  try {
    await rpc({ baseUrl: cfg.supabaseUrl, apiKey: cfg.anonKey, token: opened.session.accessToken }, action.fn, action.args);
  } catch (e) {
    return to(cfg.appUrl, `/staff/users?error=${userActionErrorCode(e)}`);
  }
  return to(cfg.appUrl, `/staff/users?done=${String(form.get("action"))}`);
}
