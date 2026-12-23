import type { NextRequest, NextResponse } from "next/server";
import { resumeHref } from "../../../../components/apply/account-block";
import { readMine } from "../../../../lib/apply-page";
import { baseConfig } from "../../../../lib/config";
import { to, withQuery } from "../../../../lib/http";
import { parseLang } from "../../../../lib/messages";
import { requireSession, RESUME_COOKIE, setShortCookie } from "../../../../lib/session-server";

export const dynamic = "force-dynamic";

// Where a reminder link lands (proxy.ts has sent a signed-out person to sign in first): the section and field the draft was left
// at. A sent application, someone else's, or no application at all goes to the account page, and says nothing about which.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const session = await requireSession("applicant");
  const cfg = baseConfig();
  const { id } = await params;
  const asked = req.nextUrl.searchParams.get("lang");
  const lang = asked ? parseLang(asked) : (session.lang ?? "en");
  const draft = (await readMine(session)).find((a) => a.id === id && a.status === "draft");
  const res = to(cfg.appUrl, draft ? resumeHref(draft, lang) : withQuery("/account", { lang }));
  if (req.cookies.has(RESUME_COOKIE)) setShortCookie(res, RESUME_COOKIE, "", 0, "/", cfg);
  return res;
}
