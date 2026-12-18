import { createHash, randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { baseConfig } from "../../../lib/config";
import { to } from "../../../lib/http";
import { gotrue, PKCE_COOKIE, setShortCookie } from "../../../lib/session-server";

// Starts a staff sign-in with the college's Google or Microsoft account (OAuth with PKCE).
export function GET(req: NextRequest): NextResponse {
  let cfg;
  try {
    cfg = baseConfig();
  } catch {
    return new NextResponse("Sign-in is not set up on this server.", { status: 503 });
  }
  const p = req.nextUrl.searchParams.get("provider");
  if (p !== "google" && p !== "azure") return to(cfg.appUrl, "/staff/sign-in?error=sso_failed");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const res = NextResponse.redirect(gotrue(cfg).authorizeUrl({ provider: p, redirectTo: `${cfg.appUrl}/auth/callback`, codeChallenge: challenge }), 303);
  setShortCookie(res, PKCE_COOKIE, verifier, 600, "/auth", cfg);
  return res;
}
