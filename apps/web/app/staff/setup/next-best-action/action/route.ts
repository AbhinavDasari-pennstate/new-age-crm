import { ApiError } from "@newage/core/auth";
import { NBA_RULES, parseRuleSet } from "@newage/core/nba";
import type { NextRequest, NextResponse } from "next/server";
import { raisedCode, staffPost } from "../../../../../lib/staff-route";

const BACK = "/staff/setup/next-best-action";

// Publish the rules as the next version. The form gives each rule a place (1 to 6) and an on switch, and the four settings; the
// shape is checked here and again by the database, which refuses anything else.
export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(req, async (c) => {
    const placed = NBA_RULES.map((code) => ({ code, place: Number(c.get(`place_${code}`)), enabled: c.get(`on_${code}`) === "1" }));
    const places = placed.map((r) => r.place).sort((a, b) => a - b);
    if (places.some((p, i) => p !== i + 1)) return c.go(BACK, { error: "invalid" });
    const rules = [...placed].sort((a, b) => a.place - b.place).map(({ code, enabled }) => ({ code, enabled }));
    const params = { call_after_hours: Number(c.get("call_after_hours")), quiet_days: Number(c.get("quiet_days")), dismiss_days: Number(c.get("dismiss_days")), remind_days: Number(c.get("remind_days")) };
    if (!parseRuleSet({ rules, params })) return c.go(BACK, { error: "invalid" });
    try {
      const r = await c.call<{ published: boolean; code?: string }>("publish_nba_rules", { p_rules: rules, p_params: params, p_note: c.get("note").slice(0, 200) || null });
      return c.go(BACK, r.published ? { done: "nba_published" } : { error: r.code ?? "failed" });
    } catch (e) {
      if (e instanceof ApiError) return c.go(BACK, { error: raisedCode(e) });
      throw e;
    }
  });
}
