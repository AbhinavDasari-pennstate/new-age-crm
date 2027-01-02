import type { SessionData } from "@newage/core/auth";
import { api } from "./session-server";

// The shapes api.list_templates and api.lead_sends return, and one typed read for each. The writes are in the route handlers.
export type Template = {
  id: string; code: string; name: string; channel: "sms" | "whatsapp" | "email"; language: "en" | "hi"; category: "marketing" | "utility" | "authentication";
  subject: string | null; body: string; variable_count: number; consent_purpose: string; dlt_template_id: string | null; dlt_header: string | null;
  dlt_category: "promotional" | "service_implicit" | "service_explicit" | "transactional" | null; wa_template_name: string | null;
  wa_approval_status: "draft" | "submitted" | "approved" | "rejected" | "paused" | null; system_use: "unknown_sender_reply" | "otp_fallback" | "breach_notice" | "fee_reminder" | "draft_reminder" | "document_deficiency" | "seat_lost" | null; active: boolean; registered: boolean;
  // Where the text is in the approval cycle (WhatsApp: Meta's word). updated_at is sent back with a move.
  state: "draft" | "submitted" | "approved" | "rejected" | "paused"; decision_note: string | null; created_by_name: string | null; submitted_at: string | null;
  submitted_by_name: string | null; decided_at: string | null; decided_by_name: string | null; updated_at: string;
};
export type LeadSend = {
  id: string; channel: string; template_id: string | null; template_name: string | null; status: "queued" | "sending" | "sent" | "failed" | "cancelled"; cancel_code: string | null;
  scheduled_at: string; sent_at: string | null; created_at: string; queued_by_name: string | null;
};

export const listTemplates = (s: SessionData) => api<Template[]>(s, "list_templates");
export const leadSends = (s: SessionData, id: string) => api<LeadSend[]>(s, "lead_sends", { p_lead_id: id });
