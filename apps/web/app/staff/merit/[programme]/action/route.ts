import { ApiError } from "@newage/core/auth";
import { rankMerit } from "@newage/core/merit";
import type { NextRequest, NextResponse } from "next/server";
import { otpConfig } from "../../../../../lib/config";
import type { MeritInputs } from "../../../../../lib/merit";
import { serviceCall } from "../../../../../lib/privacy-server";
import { parseQuota } from "../../../../../lib/seat-matrix";
import { aalOf } from "../../../../../lib/session-server";
import { raisedCode, staffPost, type StaffPost } from "../../../../../lib/staff-route";

// The two presses of a merit list. The draft is ranked here, by the engine, from what the officer may read, and saved with the
// service key: a person cannot hand in ranks of their own. Publishing is the director's own call; the database decides.
const HOME = "/staff/merit";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type List = { programme: string; intake: string; quota: string };

async function draft(c: StaffPost, list: List): Promise<string> {
  // The service key saves the draft, so the second factor is checked here, as for the other service calls.
  if (aalOf(c.session) !== "aal2") return "mfa_required";
  const args = { p_programme_id: list.programme, p_intake_id: list.intake, p_quota: list.quota };
  const attempt = async (): Promise<string> => {
    const inputs = await c.call<MeritInputs>("merit_inputs", args);
    if (!inputs.granted || inputs.code !== "ok") return inputs.code;
    const { entries } = rankMerit(inputs);
    const saved = await serviceCall<{ status: string }>(otpConfig(), "svc_save_merit_draft", { p_actor: c.session.sub, ...args, p_rule_version: inputs.rule_version, p_entries: entries });
    return saved.status;
  };
  const first = await attempt();
  return first === "changed" ? attempt() : first;
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ programme: string }> }): Promise<NextResponse> {
  const { programme } = await params;
  return staffPost(req, async (c) => {
    const intake = c.uuid("intake");
    if (!UUID.test(programme) || !intake) return c.go(HOME, { error: "bad_input" });
    const list = { programme, intake, quota: parseQuota(c.get("quota")) };
    const back = (q: { done?: string; error?: string }) => c.go(`${HOME}/${programme}`, { ...q, keep: { intake, quota: list.quota } });
    try {
      if (c.get("intent") === "draft") {
        const status = await draft(c, list);
        return back(status === "saved" ? { done: "draft" } : { error: status });
      }
      const run = c.uuid("run");
      if (c.get("intent") === "publish" && run) {
        const r = await c.call<{ status: string }>("publish_merit_list", { p_programme_id: programme, p_intake_id: intake, p_quota: list.quota, p_run_id: run });
        return back(r.status === "published" ? { done: "published" } : { error: r.status });
      }
      return back({ error: "bad_input" });
    } catch (e) {
      if (e instanceof ApiError) return back({ error: raisedCode(e) });
      throw e;
    }
  });
}
