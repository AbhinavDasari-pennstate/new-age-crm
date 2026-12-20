import { ApiError } from "@newage/core/auth";
import type { NextRequest, NextResponse } from "next/server";
import { raisedCode, staffPost } from "../../../../../lib/staff-route";

// The pilot report's one write: the administrator records the two-week baseline of the college's current process, or removes it. The database checks the
// person (setup.manage at the second factor), the window (at least two weeks, not in the future) and the figure; this only tidies what was typed.
const PAGE = "/staff/overview/pilot";
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(req, async (c) => {
    try {
      if (c.get("intent") === "clear") {
        const r = await c.call<{ saved: boolean; code?: string }>("set_pilot_baseline", { p_minutes: null, p_from: null, p_to: null, p_note: null });
        return c.go(PAGE, r.saved ? { done: "cleared" } : { error: r.code ?? "failed" });
      }
      if (c.get("intent") !== "baseline") return c.go(PAGE, { error: "bad_input" });
      const minutes = Number(c.get("minutes"));
      const from = c.get("from");
      const to = c.get("to");
      if (!Number.isFinite(minutes) || minutes <= 0 || c.get("minutes") === "") return c.go(PAGE, { error: "bad_minutes" });
      if (!DATE.test(from) || !DATE.test(to)) return c.go(PAGE, { error: "bad_dates" });
      const r = await c.call<{ saved: boolean; code?: string }>("set_pilot_baseline", { p_minutes: minutes, p_from: from, p_to: to, p_note: c.get("note") || null });
      return c.go(PAGE, r.saved ? { done: "baseline" } : { error: r.code ?? "failed" });
    } catch (e) {
      if (e instanceof ApiError) return c.go(PAGE, { error: raisedCode(e) });
      throw e;
    }
  });
}
