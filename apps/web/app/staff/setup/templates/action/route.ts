import { ApiError } from "@newage/core/auth";
import type { NextRequest, NextResponse } from "next/server";
import { raisedCode, staffPost, type StaffPost } from "../../../../../lib/staff-route";

// The Templates page: add or change a message template. The administrator types what the DLT portal or the WhatsApp provider told them;
// nothing is sent to a provider from here. The fields are checked for shape here and again by the database, which names the rule a
// refused field broke only as a short code.
const PAGE = "/staff/setup/templates";
const CHANNELS = ["sms", "whatsapp", "email"];
const CATEGORIES = ["utility", "marketing", "authentication"];
const DLT_CLASSES = ["promotional", "service_implicit", "service_explicit", "transactional"];
const WA_STATUSES = ["draft", "submitted", "approved", "rejected", "paused"];
const SYSTEM = ["unknown_sender_reply", "otp_fallback"];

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
  if (bad) return c.go(PAGE, { error: "bad_input" });
  // Only the fields of the template's own channel are sent: the other channels' fields stay empty, as the table requires.
  const sms = channel === "sms";
  const wa = channel === "whatsapp";
  const r = await c.call<{ saved: boolean; code?: string }>("save_template", {
    p_id: c.uuid("id"),
    p_fields: {
      code: c.get("code"), name: c.get("name"), channel, language, category, body, system_use: system, active: c.get("active") === "1",
      subject: channel === "email" ? c.get("subject") : "",
      dlt_template_id: sms ? c.get("dlt_template_id") : "", dlt_header: sms ? c.get("dlt_header") : "", dlt_category: sms ? dltClass : "",
      wa_template_name: wa ? c.get("wa_template_name") : "", wa_approval_status: wa ? waStatus || "draft" : "",
    },
  });
  if (r.saved) return c.go(PAGE, { done: "saved" });
  return c.go(PAGE, { error: r.code === "bad_variables" ? "bad_words" : (r.code ?? "failed") });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  return staffPost(req, async (c) => {
    try {
      return await save(c);
    } catch (e) {
      if (e instanceof ApiError) return c.go(PAGE, { error: raisedCode(e) });
      throw e;
    }
  });
}
