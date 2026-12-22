import type { NextRequest } from "next/server";
import { applicantPost, raisedFailure } from "../../../../../lib/applicant-route";

// Agree to the application part of the notice on a draft whose consent is not in force.
export async function POST(req: NextRequest): Promise<Response> {
  return applicantPost(req, async ({ get, uuid, call, go }) => {
    const [app, lead] = [uuid("app"), uuid("lead")];
    if (!app || !lead) return go("/account");
    const back = `/account/application/${app}`;
    if (get("agree") !== "1") return go(back, { error: "needs_box" });
    try {
      const r = await call<{ status: string }>("give_application_consent", { p_lead_id: lead, p_notice_id: uuid("notice_id") });
      return go(back, r.status === "given" ? {} : { error: r.status });
    } catch (e) {
      return go(back, { error: raisedFailure(e) });
    }
  });
}
