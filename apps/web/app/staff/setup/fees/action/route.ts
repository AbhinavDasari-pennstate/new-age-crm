import { ApiError } from "@newage/core/auth";
import type { NextRequest, NextResponse } from "next/server";
import { parseRupees } from "../../../../../lib/payments";
import { FEE_FORM, keepTyped } from "../../../../../lib/payments-server";
import { raisedCode, staffPost } from "../../../../../lib/staff-route";

// Save the two fees of one intake (api.save_intake_fees: setup.manage and a second factor).
const PAGE = "/staff/setup/fees";

export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(req, async (c) => {
    const intake = c.uuid("intake_id");
    if (!intake) return c.go(PAGE, { error: "bad_input" });
    const v = { intake, application_fee: c.get("application_fee").slice(0, 20), admission_fee: c.get("admission_fee").slice(0, 20) };
    const back = (error: string): NextResponse => keepTyped(c.go(PAGE, { error, keep: { intake } }), c.cfg, FEE_FORM, c.session.sub, v);
    const application = parseRupees(v.application_fee);
    const admission = parseRupees(v.admission_fee);
    if (application === null || admission === null) return back("fee");
    try {
      const r = await c.call<{ status: string; moved?: number }>("save_intake_fees", { p_intake_id: intake, p_application_paise: application, p_admission_paise: admission });
      if (r.status !== "saved") return back(r.status);
      return keepTyped(c.go(PAGE, { done: r.moved ? "moved" : "saved" }), c.cfg, FEE_FORM, c.session.sub, null);
    } catch (e) {
      if (e instanceof ApiError) return back(raisedCode(e));
      throw e;
    }
  });
}
