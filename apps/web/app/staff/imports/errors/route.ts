import { ApiError, openSession, decodeClaims, isStaffSso, rpc } from "@newage/core/auth";
import { errorReportCsv } from "@newage/core/imports";
import { NextResponse, type NextRequest } from "next/server";
import { baseConfig } from "../../../../lib/config";
import { parseLang } from "../../../../lib/messages";
import type { ImportDetail } from "../../../../lib/myday-api";
import { mtext, reasonLabels } from "../../../../lib/myday-copy";
import { nowSeconds, SESSION_COOKIE } from "../../../../lib/session-server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The file of rows an import left out: the row number as the spreadsheet shows it, and the reason, nothing else. Not a name, a phone
// number or a date. A GET, so it is a plain download link; it reads only, and the database decides who may read the run.
export async function GET(req: NextRequest): Promise<NextResponse> {
  const id = req.nextUrl.searchParams.get("run") ?? "";
  if (!UUID.test(id)) return new NextResponse(null, { status: 400 });
  let cfg;
  try {
    cfg = baseConfig();
  } catch {
    return new NextResponse(null, { status: 503 });
  }
  const opened = openSession(req.cookies.get(SESSION_COOKIE)?.value ?? "", cfg.sessionSecret, nowSeconds());
  if (!opened.ok || opened.session.kind !== "staff" || !isStaffSso(decodeClaims(opened.session.accessToken))) return new NextResponse(null, { status: 401 });
  const lang = parseLang(opened.session.lang);
  let run: ImportDetail | null;
  try {
    run = await rpc<ImportDetail | null>({ baseUrl: cfg.supabaseUrl, apiKey: cfg.anonKey, token: opened.session.accessToken }, "get_import", { p_id: id });
  } catch (e) {
    if (e instanceof ApiError) return new NextResponse(null, { status: 403 });
    throw e;
  }
  if (!run) return new NextResponse(null, { status: 404 });
  const csv = errorReportCsv(run.error_rows, reasonLabels(lang), [mtext(lang, "impErrHead"), mtext(lang, "impErrReason")]);
  // A byte order mark so a spreadsheet opens the Hindi reasons correctly.
  return new NextResponse(`\uFEFF${csv}`, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="import-rows-left-out.csv"`, "cache-control": "no-store, private" } });
}
