import type { NextRequest } from "next/server";
import { applicantPost, raisedFailure } from "../../../../../../lib/applicant-route";

// "Remove their access": an adult ends the parent's or guardian's link on their own profile. The database decides whether this
// person may, and removing it again changes nothing.
export const POST = (req: NextRequest): Promise<Response> =>
  applicantPost(req, async ({ uuid, call, go }) => {
    const lead = uuid("lead_id");
    if (!lead) return go("/account", { error: "parent_failed" });
    try {
      const r = await call<{ code?: string } | null>("remove_parent_link", { p_lead_id: lead });
      if (r?.code === "ok" || r?.code === "none") return go("/account", { done: r.code === "ok" ? "parent_removed" : "parent_none" });
      return go("/account", { error: r?.code === "no_access" ? "parent_denied" : "parent_failed" });
    } catch (e) {
      return go("/account", { error: raisedFailure(e) === "forbidden" ? "parent_denied" : "parent_failed" });
    }
  });
