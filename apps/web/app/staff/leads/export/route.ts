import { ApiError, decodeClaims, isStaffSso, openSession, rpc } from "@newage/core/auth";
import { filtersToQuery, leadsCsv, parseFilters, type ExportRow } from "@newage/core/leads";
import { NextResponse, type NextRequest } from "next/server";
import { baseConfig } from "../../../../lib/config";
import { keepSearch } from "../../../../lib/lead-search";
import { sameOrigin, to } from "../../../../lib/http";
import { readCappedForm } from "../../../../lib/read-capped";
import { nowSeconds, SESSION_COOKIE } from "../../../../lib/session-server";

// The masked file of the leads this person may export (api.export_leads_masked: the right, a second factor, their scope; one
// privileged_read row says how many rows left). A masked phone and email only, and a formula in a name cannot run in a sheet.
// The file is the view the person was looking at (the page's filters travel in the form). A view over the cap is not cut off
// quietly: the database refuses it and the list says to filter first.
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
  if (!isStaffSso(decodeClaims(opened.session.accessToken))) return to(cfg.appUrl, "/staff/sign-in?error=sso_required");
  const form = await readCappedForm(req);
  if (form instanceof NextResponse) return form;
  const filters = parseFilters((k) => form.get(k)?.toString());
  try {
    const r = await rpc<{ granted: boolean; code: string; rows?: ExportRow[] }>({ baseUrl: cfg.supabaseUrl, apiKey: cfg.anonKey, token: opened.session.accessToken }, "export_leads_masked", { p_limit: 5000, p_filters: filters });
    if (r.code === "too_many") {
      const back = to(cfg.appUrl, `/staff/leads${filtersToQuery(filters, { error: "too_many", searched: filters.q ? "1" : undefined })}`);
      return keepSearch(back, cfg, opened.session.sub, filters.q);
    }
    if (!r.granted || !r.rows) return to(cfg.appUrl, `/staff/leads?error=${r.code === "mfa_required" ? "mfa_required" : "not_permitted"}`);
    return new NextResponse(leadsCsv(r.rows), {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="leads-${new Date().toISOString().slice(0, 10)}.csv"`, "Cache-Control": "no-store, private" },
    });
  } catch (e) {
    return to(cfg.appUrl, `/staff/leads?error=${e instanceof ApiError && e.code === "42501" ? "not_permitted" : "no_file"}`);
  }
}
