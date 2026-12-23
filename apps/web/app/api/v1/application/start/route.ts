import type { NextRequest } from "next/server";
import { applicantPost, raisedFailure } from "../../../../../lib/applicant-route";

// Start an application (agreeing to the notice first when that is not in force), or change a draft's programme choices.
export async function POST(req: NextRequest): Promise<Response> {
  return applicantPost(req, async ({ get, uuid, call, go }) => {
    const lead = uuid("lead");
    if (!lead) return go("/account");
    const app = uuid("app");
    const back = `/account/apply?lead=${lead}${app ? `&app=${app}` : ""}`;
    const programmes = ["p1", "p2", "p3"].flatMap((k) => uuid(k) ?? []);
    if (!uuid("p1")) return go(back, { error: "bad_choice" });
    try {
      if (app) {
        const r = await call<{ saved: boolean; code: string }>("set_programme_choices", { p_application_id: app, p_programme_ids: programmes });
        return r.saved ? go(`/account/application/${app}`) : go(back, { error: r.code });
      }
      if (get("notice_id")) {
        if (get("agree") !== "1") return go(back, { error: "needs_box" });
        const r = await call<{ status: string }>("give_application_consent", { p_lead_id: lead, p_notice_id: uuid("notice_id") });
        if (r.status !== "given") return go(back, { error: r.status });
      }
      const r = await call<{ started: true; id: string } | { started: false; code: string }>("start_application", { p_lead_id: lead, p_intake_id: uuid("intake"), p_programme_ids: programmes });
      return r.started ? go(`/account/application/${r.id}`) : go(back, { error: r.code });
    } catch (e) {
      return go(back, { error: raisedFailure(e) });
    }
  });
}
