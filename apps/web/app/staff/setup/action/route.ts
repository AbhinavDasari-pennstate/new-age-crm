import { openSession, rpc } from "@newage/core/auth";
import { NextResponse, type NextRequest } from "next/server";
import { baseConfig } from "../../../../lib/config";
import { sameOrigin, to, withQuery } from "../../../../lib/http";
import { readCappedForm } from "../../../../lib/read-capped";
import { nowSeconds, SESSION_COOKIE, setShortCookie } from "../../../../lib/session-server";
import { parseSetupForm, SETUP_COOKIE, setupErrorCode } from "../../../../lib/setup-actions";
import { sealValue } from "../../../../lib/signed";

const KEEP_SECONDS = 300;

// Save a programme or an intake from Setup. The database decides whether the signed-in person may (setup.manage at aal2);
// this checks the shape of the form and turns a refusal into a code. When something is refused, what was typed goes back
// in a short sealed cookie so a long form is not lost over one wrong line.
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
  const refuse = (error: string, edit: string, line?: number): NextResponse => {
    const res = to(cfg.appUrl, withQuery("/staff/setup", { edit, error, line }));
    const typed = Object.fromEntries([...form.entries()].filter((e): e is [string, string] => typeof e[1] === "string").map(([k, v]) => [k, v.slice(0, 4000)]));
    setShortCookie(res, SETUP_COOKIE, sealValue(typed, cfg.sessionSecret, "setup", nowSeconds() + KEEP_SECONDS), KEEP_SECONDS, "/staff/setup", cfg);
    return res;
  };
  const action = parseSetupForm(form);
  if ("error" in action) return refuse(action.error, action.edit, action.line);
  try {
    await rpc({ baseUrl: cfg.supabaseUrl, apiKey: cfg.anonKey, token: opened.session.accessToken }, action.fn, { p: action.p });
  } catch (e) {
    return refuse(setupErrorCode(e), action.edit);
  }
  return to(cfg.appUrl, withQuery("/staff/setup", { done: action.fn === "save_intake" ? "intake" : "programme" }));
}
