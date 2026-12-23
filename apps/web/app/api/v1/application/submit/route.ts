import type { NextRequest } from "next/server";
import { applicantPost, raisedFailure } from "../../../../../lib/applicant-route";

export async function POST(req: NextRequest): Promise<Response> {
  return applicantPost(req, async ({ uuid, call, go }) => {
    const app = uuid("app");
    if (!app) return go("/account");
    const page = `/account/application/${app}`;
    try {
      const r = await call<{ submitted: boolean; code: string }>("submit_application", { p_application_id: app });
      if (r.submitted) return go(page, { done: "1" });
      return r.code === "already_submitted" || r.code === "no_access" ? go(page) : go(`${page}/check`, { error: r.code });
    } catch (e) {
      return go(`${page}/check`, { error: raisedFailure(e) });
    }
  });
}
