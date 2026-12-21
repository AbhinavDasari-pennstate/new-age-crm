import { ApiError, openSession, rpc } from "@newage/core/auth";
import { NextResponse, type NextRequest } from "next/server";
import { baseConfig } from "../../../../../lib/config";
import { sameOrigin, to } from "../../../../../lib/http";
import { readCappedForm } from "../../../../../lib/read-capped";
import { nowSeconds, SESSION_COOKIE } from "../../../../../lib/session-server";

// Record, change or clear the references that open the parent-led path. The database decides who may (setup.manage, second
// factor) and writes an audit row that names the columns changed, never the references themselves.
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
  const text = (k: string): string => String(form.get(k) ?? "").trim().slice(0, 201);
  const signoff = text("signoff_ref");
  const dl = text("digilocker_ref");
  if (signoff.length > 200 || dl.length > 200) return to(cfg.appUrl, "/staff/setup/parent-path?error=bad_input");
  try {
    const out = await rpc<{ status?: string } | null>({ baseUrl: cfg.supabaseUrl, apiKey: cfg.anonKey, token: opened.session.accessToken }, "set_parent_path", { p_signoff_ref: signoff || null, p_digilocker_ref: dl || null });
    return to(cfg.appUrl, `/staff/setup/parent-path?${out?.status === "saved" ? "done=saved" : `error=${out?.status === "sign_off_required" ? "sign_off_required" : out?.status === "denied" ? "forbidden" : "failed"}`}`);
  } catch (e) {
    return to(cfg.appUrl, `/staff/setup/parent-path?error=${e instanceof ApiError && e.code === "42501" ? "forbidden" : "failed"}`);
  }
}
