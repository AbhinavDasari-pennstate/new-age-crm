import { ApiError, decodeClaims, isStaffSso, openSession, rpc } from "@newage/core/auth";
import { documentsRuntime } from "@newage/core/documents";
import { NextResponse, type NextRequest } from "next/server";
import { baseConfig } from "../../../../../lib/config";
import { to } from "../../../../../lib/http";
import { parseLang, type Lang } from "../../../../../lib/messages";
import { st, type ScrutinyKey } from "../../../../../lib/scrutiny-copy";
import { UUID } from "../../../../../lib/scrutiny";
import { nowSeconds, SESSION_COOKIE } from "../../../../../lib/session-server";

// The address the officer's page shows a file from. Each time it is asked for, the database decides and writes one audit row,
// and the person is sent to a link that lives 60 seconds. Anything it will not show is a sentence, never a broken frame.

export const dynamic = "force-dynamic";

const say = (status: number, lang: Lang, key: ScrutinyKey): NextResponse =>
  new NextResponse(`<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>New Age</title></head><body style="font-family:system-ui,sans-serif;padding:1rem"><p>${st(lang)(key)}</p></body></html>`, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store, private" },
  });

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const cfg = baseConfig();
  const opened = openSession(req.cookies.get(SESSION_COOKIE)?.value ?? "", cfg.sessionSecret, nowSeconds());
  if (!opened.ok || opened.session.kind !== "staff") return to(cfg.appUrl, "/staff/sign-in");
  const session = opened.session;
  if (!isStaffSso(decodeClaims(session.accessToken))) return to(cfg.appUrl, "/staff/sign-in?error=sso_required");
  const lang = parseLang(session.lang);
  const { id } = await params;
  // A link on another site must not make this person's browser open a file and write it down as looked at.
  if (req.headers.get("sec-fetch-site") === "cross-site" || !UUID.test(id)) return say(403, lang, "fileRefused");
  const runtime = documentsRuntime(process.env);
  if (!runtime) return say(503, lang, "noStore");
  try {
    const r = await rpc<{ granted?: boolean; key?: string; content_type?: string } | null>(
      { baseUrl: cfg.supabaseUrl, apiKey: cfg.anonKey, token: session.accessToken }, "open_document", { p_document_id: id },
    );
    if (!r?.granted || !r.key || !r.content_type) return say(403, lang, "fileRefused");
    const res = to(cfg.appUrl, await runtime.store.readLink(r.key, r.content_type));
    res.headers.set("cache-control", "no-store, private");
    return res;
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    return say(403, lang, "fileRefused");
  }
}
