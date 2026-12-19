import { ApiError } from "@newage/core/auth";
import type { RawExport } from "@newage/core/privacy";
import type { NextRequest, NextResponse } from "next/server";
import { exportFile } from "../../../../lib/privacy-server";
import { raisedCode, staffPost } from "../../../../lib/staff-route";

// The access file for an open access request: api.privacy_export lets the DPO read one only for the profile of that request, with a
// second factor, and writes an audit row for it. The file is a download, never a page.
export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(req, async (c) => {
    const request = c.uuid("request");
    const lead = c.uuid("lead");
    if (!request || !lead) return c.go("/staff/privacy", { error: "bad_input" });
    try {
      const r = await c.call<{ granted: boolean; code?: string; data?: RawExport }>("privacy_export", { p_lead_id: lead, p_request_id: request });
      if (!r.granted || !r.data) return c.go(`/staff/privacy/${request}`, { error: "not_permitted" });
      return await exportFile(r.data);
    } catch (e) {
      if (e instanceof ApiError) return c.go(`/staff/privacy/${request}`, { error: raisedCode(e) });
      throw e;
    }
  });
}
