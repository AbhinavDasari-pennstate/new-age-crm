import { ApiError } from "@newage/core/auth";
import type { NextRequest, NextResponse } from "next/server";
import { raisedCode, staffPost } from "../../../../lib/staff-route";

// Merge a pair into the lead to keep, or say the pair are not duplicates.
export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(req, async (c) => {
    const keep = c.uuid("keep");
    const other = c.uuid("other");
    const intent = c.get("intent");
    if (!keep || !other || keep === other || (intent !== "merge" && intent !== "dismiss")) return c.go("/staff/duplicates", { error: "bad_input" });
    try {
      if (intent === "merge") {
        const r = await c.call<{ merged: boolean; code?: string }>("merge_leads", { p_survivor: keep, p_duplicate: other, p_choices: {} });
        return r.merged ? c.go(`/staff/leads/${keep}`, { done: "merged" }) : c.go("/staff/duplicates", { error: r.code ?? "failed" });
      }
      const r = await c.call<{ dismissed: boolean; code?: string }>("dismiss_duplicate", { p_a: keep, p_b: other });
      return c.go("/staff/duplicates", r.dismissed ? { done: "dismissed" } : { error: r.code ?? "failed" });
    } catch (e) {
      if (e instanceof ApiError) return c.go("/staff/duplicates", { error: raisedCode(e) });
      throw e;
    }
  });
}
