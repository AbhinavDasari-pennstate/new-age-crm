import { ApiError } from "@newage/core/auth";
import type { NextRequest, NextResponse } from "next/server";
import { raisedCode, staffPost, type StaffPost } from "../../../../../lib/staff-route";
import { parseTargetDays } from "../../../../../lib/overview-api";
import { parseReasons } from "../../../../../lib/setup-forms";

// The Stages and Rules page: seed the default stages, write a stage, write or delete an assignment rule. Setup is for the
// administrator; the database refuses anyone else.
const PAGE = "/staff/setup/stages";
const KINDS = ["open", "qualified", "closed"];

async function saveStage(c: StaffPost): Promise<NextResponse> {
  const reasons = parseReasons(c.form.get("reasons")?.toString() ?? "");
  const position = Number(c.get("position"));
  if (!reasons || !Number.isInteger(position) || !KINDS.includes(c.get("kind")) || !c.get("name_en") || !c.get("name_hi")) return c.go(PAGE, { error: reasons ? "bad_input" : "bad_sub_reason" });
  // The target is optional: blank clears it. It is checked before anything is written, so a bad one leaves the stage as it was.
  const target = parseTargetDays(c.get("target_days"));
  if (target === "bad") return c.go(PAGE, { error: "bad_target" });
  const r = await c.call<{ saved: boolean; id?: string; code?: string }>("save_stage", {
    p_id: c.uuid("id"), p_code: c.get("code"), p_name_en: c.get("name_en"), p_name_hi: c.get("name_hi"), p_position: position, p_kind: c.get("kind"), p_sub_reasons: reasons, p_active: c.get("active") === "1",
  });
  if (!r.saved) return c.go(PAGE, { error: r.code ?? "failed" });
  // A new stage has no target until one is typed; an existing one is written even when blank, which clears it.
  const id = r.id ?? c.uuid("id");
  if (id && (target !== null || c.uuid("id"))) {
    const t = await c.call<{ saved: boolean; code?: string }>("set_stage_target", { p_stage_id: id, p_days: target });
    if (!t.saved) return c.go(PAGE, { error: t.code ?? "failed" });
  }
  return c.go(PAGE, { done: "saved" });
}

async function saveRule(c: StaffPost): Promise<NextResponse> {
  const team = c.uuid("team");
  const priority = Number(c.get("priority"));
  if (!team || !c.get("name") || !Number.isInteger(priority) || priority < 1 || priority > 10000) return c.go(PAGE, { error: "bad_input" });
  const r = await c.call<{ saved: boolean; code?: string }>("save_assignment_rule", {
    p_id: c.uuid("id"), p_name: c.get("name"), p_team_id: team, p_programme_ids: c.uuids("programmes"), p_priority: priority, p_active: c.get("active") === "1",
  });
  return c.go(PAGE, r.saved ? { done: "saved" } : { error: r.code ?? "failed" });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(req, async (c) => {
    try {
      switch (c.get("intent")) {
        case "seed": {
          const r = await c.call<{ seeded: boolean; code?: string }>("seed_default_stages");
          return c.go(PAGE, r.seeded ? { done: "seeded" } : { error: r.code ?? "failed" });
        }
        case "stage": return await saveStage(c);
        case "rule": return await saveRule(c);
        case "delete_rule": {
          const id = c.uuid("id");
          if (!id) return c.go(PAGE, { error: "bad_input" });
          const r = await c.call<{ deleted: boolean; code?: string }>("delete_assignment_rule", { p_id: id });
          return c.go(PAGE, r.deleted ? { done: "deleted" } : { error: r.code ?? "failed" });
        }
        default:
          return c.go(PAGE, { error: "bad_input" });
      }
    } catch (e) {
      if (e instanceof ApiError) return c.go(PAGE, { error: raisedCode(e) });
      throw e;
    }
  });
}
