import { ApiError } from "@newage/core/auth";
import type { NextRequest, NextResponse } from "next/server";
import { fromInputValue } from "../../../../lib/dates";
import { raisedCode, staffPost } from "../../../../lib/staff-route";

// Mark a follow-up done, or give it a new time. The page it came from (the Follow-ups list or a lead's record) comes back.
export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(req, async (c) => {
    const task = c.uuid("task");
    const intent = c.get("intent");
    if (!task || (intent !== "done" && intent !== "move")) return c.back("/staff/follow-ups", { error: "bad_input" });
    let due: string | null = null;
    if (intent === "move") {
      due = fromInputValue(c.get("when"));
      // "Tomorrow, same time" sends the current due time and a number of days instead of a typed time.
      const was = Date.parse(c.get("was"));
      if (!due && c.get("days") === "1" && !Number.isNaN(was)) due = new Date(was + 24 * 3600_000).toISOString();
      if (!due) return c.back("/staff/follow-ups", { error: "bad_input" });
    }
    try {
      const r = await c.call<{ updated: boolean; code?: string }>("update_follow_up", { p_task_id: task, p_action: intent === "done" ? "done" : "reschedule", p_due_at: due });
      return c.back("/staff/follow-ups", r.updated ? { done: intent === "done" ? "follow_done" : "rescheduled" } : { error: r.code ?? "failed" });
    } catch (e) {
      if (e instanceof ApiError) return c.back("/staff/follow-ups", { error: raisedCode(e) });
      throw e;
    }
  });
}
