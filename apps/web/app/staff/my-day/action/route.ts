import { ApiError } from "@newage/core/auth";
import { DISMISS_REASONS, NBA_RULES } from "@newage/core/nba";
import type { NextRequest, NextResponse } from "next/server";
import { raisedCode, staffPost } from "../../../../lib/staff-route";

const BACK = "/staff/my-day";

// Two things a person does with a suggestion on My Day: set it aside with a reason from the fixed list, or snooze it a day. A snooze
// moves the follow-up when the lead has one; with none to move, it sets the suggestion aside as "wrong time".
export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(req, async (c) => {
    const lead = c.uuid("lead");
    const rule = c.get("rule");
    const intent = c.get("intent");
    if (!lead || (intent !== "dismiss" && intent !== "snooze") || !(NBA_RULES as readonly string[]).includes(rule)) return c.back(BACK, { error: "bad_input" });
    try {
      if (intent === "snooze" && c.uuid("task")) {
        const due = new Date(Date.now() + 24 * 3600_000).toISOString();
        const r = await c.call<{ updated: boolean; code?: string }>("update_follow_up", { p_task_id: c.uuid("task"), p_action: "reschedule", p_due_at: due });
        return c.back(BACK, r.updated ? { done: "snoozed" } : { error: r.code ?? "failed" });
      }
      const reason = intent === "snooze" ? "wrong_time" : c.get("reason");
      if (!(DISMISS_REASONS as readonly string[]).includes(reason)) return c.back(BACK, { error: "bad_input" });
      const r = await c.call<{ dismissed: boolean; code?: string }>("dismiss_suggestion", { p_lead_id: lead, p_rule: rule, p_reason: reason });
      return c.back(BACK, r.dismissed ? { done: intent === "snooze" ? "snoozed" : "suggestion_set" } : { error: r.code ?? "failed" });
    } catch (e) {
      if (e instanceof ApiError) return c.back(BACK, { error: raisedCode(e) });
      throw e;
    }
  });
}
