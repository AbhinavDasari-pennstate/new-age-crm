import { openSession } from "@newage/core/auth";
import { NextResponse, type NextRequest } from "next/server";
import { baseConfig } from "../../lib/config";
import { sameOrigin, to, withQuery } from "../../lib/http";
import { clearSession, gotrue, nowSeconds, SESSION_COOKIE } from "../../lib/session-server";

// "Sign out on this device": the cookie goes, the Supabase session ends, and the browser drops what it cached.
export async function POST(req: NextRequest): Promise<NextResponse> {
  let cfg;
  try {
    cfg = baseConfig();
  } catch {
    return new NextResponse("Sign-in is not set up on this server.", { status: 503 });
  }
  if (!sameOrigin(req.headers, cfg.appUrl)) return new NextResponse(null, { status: 403 });
  const raw = req.cookies.get(SESSION_COOKIE)?.value;
  const opened = raw ? openSession(raw, cfg.sessionSecret, nowSeconds()) : null;
  const session = opened && (opened.ok || "session" in opened) ? opened.session : null;
  if (session) await gotrue(cfg).logout(session.accessToken);
  const res = to(cfg.appUrl, withQuery(session?.kind === "staff" ? "/staff/sign-in" : "/sign-in", { error: "signed_out", lang: session?.lang }));
  clearSession(res, cfg);
  // Clearing "storage" also unregisters the worker and removes its offline page.
  res.headers.set("Clear-Site-Data", req.headers.get("x-storage-cleared") === "1" ? '"cache"' : '"cache", "storage"');
  return res;
}
