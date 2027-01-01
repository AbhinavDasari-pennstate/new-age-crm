import { ApiError } from "@newage/core/auth";
import type { NextRequest, NextResponse } from "next/server";
import { raisedCode, staffPost, type StaffPost } from "../../../../../lib/staff-route";
import { keepTemplateForm } from "../../../../../lib/template-form";

// The Templates page: add or change a message template. The administrator types what the DLT portal or the WhatsApp provider told them;
// nothing is sent to a provider from here. The fields are checked for shape here and again by the database, which names the rule a
// refused field broke only as a short code.
const PAGE = "/staff/setup/templates";
const CHANNELS = ["sms", "whatsapp", "email"];
const CATEGORIES = ["utility", "marketing", "authentication"];
const DLT_CLASSES = ["promotional", "service_implicit", "service_explicit", "transactional"];
const WA_STATUSES = ["draft", "submitted", "approved", "rejected", "paused"];
const SYSTEM = ["unknown_sender_reply", "otp_fallback", "breach_notice", "draft_reminder", "document_deficiency", "fee_reminder"];
// The rule of the table that a refused field broke (the database names the rule, never the value) and the code the page has a sentence for.
const RULE_CODE: Record<string, string> = {
  templates_dlt_template_id_check: "tpl_dlt_id", templates_dlt_header_check: "tpl_dlt_header", templates_wa_template_name_check: "tpl_wa_name", templates_code_check: "tpl_code",
  templates_name_check: "tpl_name", templates_subject_check: "tpl_subject", templates_body_check: "tpl_body", templates_dlt_class: "tpl_dlt_class", templates_system_use: "tpl_system",
  templates_vars_match: "bad_words",
};

async function save(c: StaffPost): Promise<NextResponse> {
  const channel = c.get("channel");
  const category = c.get("category");
  const language = c.get("language");
  const dltClass = c.get("dlt_category");
  const waStatus = c.get("wa_approval_status");
  const system = c.get("system_use");
  const body = c.get("body");
  const bad =
    !CHANNELS.includes(channel) || !CATEGORIES.includes(category) || !["en", "hi"].includes(language) || !c.get("code") || !c.get("name") || !body ||
    (dltClass !== "" && !DLT_CLASSES.includes(dltClass)) || (waStatus !== "" && !WA_STATUSES.includes(waStatus)) || (system !== "" && !SYSTEM.includes(system)) ||
    body.length > 1600 || (channel === "email" && !c.get("subject"));
  // A refusal goes back to the form with what was typed, so a long text is not typed again.
  const refused = (error: string): NextResponse => keepTemplateForm(c.go(PAGE, { error }), c.cfg, c.get);
  if (bad) return refused("bad_input");
  // The link slot belongs to the two application reminders and to no other text (the database refuses the same).
  const reminder = system === "draft_reminder" || system === "fee_reminder";
  if (reminder && !body.includes("{{resume}}")) return refused("tpl_needs_resume");
  if (!reminder && body.includes("{{resume}}")) return refused("tpl_resume_only");
  // Only the fields of the template's own channel are sent: the other channels' fields stay empty, as the table requires.
  const sms = channel === "sms";
  const wa = channel === "whatsapp";
  const r = await c.call<{ saved: boolean; code?: string; constraint?: string }>("save_template", {
    p_id: c.uuid("id"),
    p_fields: {
      code: c.get("code"), name: c.get("name"), channel, language, category, body, system_use: system, active: c.get("active") === "1",
      subject: channel === "email" ? c.get("subject") : "",
      dlt_template_id: sms ? c.get("dlt_template_id") : "", dlt_header: sms ? c.get("dlt_header") : "", dlt_category: sms ? dltClass : "",
      wa_template_name: wa ? c.get("wa_template_name") : "", wa_approval_status: wa ? waStatus || "draft" : "",
      // The messages about documents and about the fee are part of the application, not of counselling: the database takes them with this purpose only.
      ...(system === "document_deficiency" || system === "fee_reminder" ? { consent_purpose: "application_processing" } : {}),
    },
  });
  if (r.saved) return c.go(PAGE, { done: "saved" });
  if (r.code === "bad_variables") return refused("bad_words");
  if (r.code === "duplicate") return refused("tpl_duplicate");
  if (r.code === "invalid" && r.constraint && RULE_CODE[r.constraint]) return refused(RULE_CODE[r.constraint] as string);
  return refused(r.code ?? "failed");
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(req, async (c) => {
    try {
      return await save(c);
    } catch (e) {
      if (e instanceof ApiError) return keepTemplateForm(c.go(PAGE, { error: raisedCode(e) }), c.cfg, c.get);
      throw e;
    }
  });
}
