import { ApiError } from "@newage/core/auth";
import type { NextRequest } from "next/server";
import { applicantPost, raisedFailure } from "../../../../lib/applicant-route";
import { sealRequestText } from "../../../../lib/privacy-crypto";

const KINDS = ["correction", "erasure", "grievance", "nomination"];
const BACK = "/account/privacy";

// A request from the person's own page: a correction, an erasure, a grievance or a nomination. Access is the download beside it. The
// text is sealed under the profile's id before it leaves this server; the database decides whether this person may ask about this
// profile, and an erasure then waits for the DPO and a second person.
export async function POST(req: NextRequest): Promise<Response> {
  return applicantPost(req, async (c) => {
    const lead = c.uuid("lead_id");
    const kind = c.get("kind");
    const text = c.get("text");
    if (!lead || !KINDS.includes(kind)) return c.go(BACK, { error: "bad_input" });
    if (text.length > 4000) return c.go(BACK, { error: "too_long" });
    try {
      const r = await c.call<{ created?: boolean; code?: string }>("create_privacy_request", { p_lead_id: lead, p_kind: kind, p_details_enc: await sealRequestText(lead, text) });
      return r.created ? c.go(BACK, { done: "sent" }) : c.go(BACK, { error: r.code ?? "failed" });
    } catch (e) {
      if (e instanceof ApiError) return c.go(BACK, { error: raisedFailure(e) });
      throw e;
    }
  });
}
