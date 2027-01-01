import { ApiError } from "@newage/core/auth";
import { rulesFromForm } from "@newage/core/merit";
import type { NextRequest, NextResponse } from "next/server";
import { keptRules, keptSeats, parseQuota, seatCells } from "../../../../../lib/seat-matrix";
import { raisedCode, staffPost, type StaffPost } from "../../../../../lib/staff-route";

// The seats of one programme and quota, and the merit rules. The database decides who may, and answers with a code.
const LIST = "/staff/seat-matrix";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function saveSeats(c: StaffPost, programme: string, page: string, intake: string): Promise<NextResponse> {
  const quota = parseQuota(c.get("quota"));
  const refused = (error: string) => c.go(page, { error, keep: { intake, quota, form: "seats", ...keptSeats(c.form) } });
  const cells = seatCells(c.form);
  if (!cells) return refused("bad_input");
  // Nothing was changed, so there is nothing to write over what is there now.
  if (cells.length === 0) return c.go(page, { done: "seats", keep: { intake, quota } });
  const r = await c.call<{ status: string }>("save_seats", { p_programme_id: programme, p_intake_id: intake, p_quota: quota, p_cells: cells });
  return r.status === "saved" ? c.go(page, { done: "seats", keep: { intake, quota } }) : refused(r.status);
}

async function saveRules(c: StaffPost, programme: string, page: string, intake: string): Promise<NextResponse> {
  const keep = { intake, quota: parseQuota(c.get("quota")) };
  // Back to the rules, where the note is: on a phone they are far below the top.
  const at = `${page}#rules`;
  const refused = (error: string, problem = "") => c.go(at, { error, keep: { ...keep, form: "rules", problem, ...keptRules(c.form) } });
  const parsed = rulesFromForm(c.form);
  if ("problem" in parsed) return refused("bad_rules", parsed.problem);
  const version = Number(c.get("version"));
  const r = await c.call<{ status: string; problem?: string }>("save_merit_rules", {
    p_programme_id: programme, p_intake_id: intake, p_rules: parsed.rules, p_expected_version: Number.isInteger(version) ? version : 0,
  });
  if (r.status === "saved") return c.go(at, { done: "rules", keep });
  if (r.status === "same") return c.go(at, { done: "same", keep });
  return refused(r.status, r.problem);
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ programme: string }> }): Promise<NextResponse> {
  const { programme } = await params;
  return staffPost(req, async (c) => {
    const intake = c.uuid("intake");
    if (!UUID.test(programme) || !intake) return c.go(LIST, { error: "bad_input" });
    const page = `${LIST}/${programme}`;
    try {
      if (c.get("intent") === "seats") return await saveSeats(c, programme, page, intake);
      if (c.get("intent") === "rules") return await saveRules(c, programme, page, intake);
      return c.go(page, { error: "bad_input", keep: { intake } });
    } catch (e) {
      if (e instanceof ApiError) {
        const rules = c.get("intent") === "rules";
        return c.go(rules ? `${page}#rules` : page, { error: raisedCode(e), keep: { intake, ...(rules ? { form: "rules" } : {}) } });
      }
      throw e;
    }
  });
}
