import { ApiError } from "@newage/core/auth";
import type { RawExport } from "@newage/core/privacy";
import type { NextRequest } from "next/server";
import { applicantPost, raisedFailure } from "../../../../lib/applicant-route";
import { exportFile } from "../../../../lib/privacy-server";

const BACK = "/account/privacy";

// "Download my data": the file of what the college holds about this person, from api.privacy_export, which answers only for the
// holder's own profiles and writes an audit row. Never a page, never cached.
export async function POST(req: NextRequest): Promise<Response> {
  return applicantPost(req, async (c) => {
    const lead = c.uuid("lead_id");
    if (!lead) return c.go(BACK, { error: "bad_input" });
    try {
      const r = await c.call<{ granted: boolean; code?: string; data?: RawExport }>("privacy_export", { p_lead_id: lead });
      if (!r.granted || !r.data) return c.go(BACK, { error: "no_access" });
      return await exportFile(r.data);
    } catch (e) {
      if (e instanceof ApiError) return c.go(BACK, { error: raisedFailure(e) });
      throw e;
    }
  });
}
