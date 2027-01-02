import { ApiError } from "@newage/core/auth";
import type { NextRequest, NextResponse } from "next/server";
import { raisedCode, staffPost, type StaffPost } from "../../../../../lib/staff-route";
import { keepTemplateForm } from "../../../../../lib/template-form";

// The Templates pages: save a draft, or record a move of the approval cycle (submitted, approved, refused, paused, back to draft, off, on).
// A person types what the DLT portal or Meta decided; nothing is sent to a provider from here. The fields are checked for shape here and
// again by the database, which names the rule a refused field broke only as a short code.
const LIST = "/staff/setup/templates";
const CHANNELS = ["sms", "whatsapp", "email"];
const CATEGORIES = ["utility", "marketing", "authentication"];
const SYSTEM = ["unknown_sender_reply", "otp_fallback", "breach_notice", "draft_reminder", "document_deficiency", "fee_reminder", "seat_lost"];
const MOVES = ["submit", "approve", "reject", "pause", "reopen", "off", "on"];
// The rule of the table that a refused field broke (the database names the rule, never the value) and the code the page has a sentence for.
const RULE_CODE: Record<string, string> = {
  templates_dlt_template_id_check: "tpl_dlt_id", templates_dlt_header_check: "tpl_dlt_header", templates_dlt_category_check: "tpl_dlt_class_missing", templates_wa_template_name_check: "tpl_wa_name",
  templates_code_check: "tpl_code", templates_name_check: "tpl_name", templates_subject_check: "tpl_subject", templates_body_check: "tpl_body", templates_dlt_class: "tpl_dlt_class",
  templates_system_use: "tpl_system", templates_vars_match: "bad_words",
};
type Answer = { saved?: boolean; moved?: boolean; id?: string; code?: string; constraint?: string };

// A browser posts line breaks as CR LF. The text is stored as the person typed it, so a DLT text matches the registered one.
const plain = (text: string): string => text.replace(/\r\n?/g, "\n");
const refusedCode = (r: Answer): string => {
  if (r.code === "invalid" && r.constraint && RULE_CODE[r.constraint]) return RULE_CODE[r.constraint] as string;
  return r.code ?? "failed";
};

async function save(c: StaffPost, refused: (error: string) => NextResponse): Promise<NextResponse> {
  const channel = c.get("channel");
  const category = c.get("category");
  const language = c.get("language");
  const system = c.get("system_use");
  const body = plain(c.get("body"));
  const bad =
    !CHANNELS.includes(channel) || !CATEGORIES.includes(category) || !["en", "hi"].includes(language) || !c.get("code") || !c.get("name") || !body ||
    (system !== "" && !SYSTEM.includes(system)) || body.length > 1600 || (channel === "email" && !c.get("subject"));
  if (bad) return refused("bad_input");
  // The link slot belongs to the two application reminders and to no other text (the database refuses the same).
  const reminder = system === "draft_reminder" || system === "fee_reminder";
  if (reminder && !body.includes("{{resume}}")) return refused("tpl_needs_resume");
  if (!reminder && body.includes("{{resume}}")) return refused("tpl_resume_only");
  // Only the fields of the template's own channel are sent: the other channels' fields stay empty, as the table requires.
  // Every save here is a draft, the manager's too: approving is its own move.
  const r = await c.call<Answer>("save_template", {
    p_id: c.uuid("id"),
    p_fields: {
      code: c.get("code"), name: c.get("name"), channel, language, category, body, system_use: system, approval_status: "draft",
      subject: channel === "email" ? c.get("subject") : "",
      dlt_template_id: "", dlt_header: channel === "sms" ? c.get("dlt_header") : "", dlt_category: "",
      wa_template_name: channel === "whatsapp" ? c.get("wa_template_name") : "", wa_approval_status: "",
      // The messages about documents, about the fee and about a lost seat are part of the application, not of counselling: the database takes them with this purpose only.
      ...(system === "document_deficiency" || system === "fee_reminder" || system === "seat_lost" ? { consent_purpose: "application_processing" } : {}),
    },
  });
  if (r.saved) return c.go(r.id ? `${LIST}/${r.id}` : LIST, { done: "saved" });
  if (r.code === "bad_variables") return refused("bad_words");
  if (r.code === "duplicate") return refused("tpl_duplicate");
  return refused(refusedCode(r));
}

async function move(c: StaffPost, id: string | null, refused: (error: string) => NextResponse): Promise<NextResponse> {
  const action = c.get("move");
  if (!id || !c.get("seen") || !MOVES.includes(action)) return refused("bad_input");
  const fields: Record<string, string> =
    action === "approve" ? { dlt_template_id: c.get("dlt_template_id"), dlt_header: c.get("dlt_header"), dlt_category: c.get("dlt_category"), wa_template_name: c.get("wa_template_name") }
    : action === "reject" ? { note: plain(c.get("note")).replace(/\n+/g, " ") }
    : {};
  // p_seen goes back exactly as list_templates gave it: a text changed since is not decided on.
  const r = await c.call<Answer>("move_template", { p_id: id, p_action: action, p_seen: c.get("seen"), p_fields: fields });
  if (r.moved) return c.go(`${LIST}/${id}`, { done: `moved_${action}` });
  if (r.code === "not_found") return c.go(LIST, { error: "not_found" });
  return refused(refusedCode(r));
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(req, async (c) => {
    const id = c.uuid("id");
    const from = c.uuid("from");
    const language = c.get("language") === "hi" ? "hi" : "en";
    const page = id ? `${LIST}/${id}` : c.get("move") ? LIST : `${LIST}/new`;
    // A refusal goes back to the form with what was typed, so a long text is not typed again.
    const refused = (error: string): NextResponse =>
      keepTemplateForm(c.go(page, { error, ...(!id && from ? { keep: { from, language } } : {}) }), c.cfg, (k) => plain(c.get(k)));
    try {
      return c.get("move") ? await move(c, id, refused) : await save(c, refused);
    } catch (e) {
      if (e instanceof ApiError) return refused(raisedCode(e));
      throw e;
    }
  });
}
