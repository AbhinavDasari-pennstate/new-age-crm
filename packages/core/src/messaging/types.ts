// Messaging (blueprint 1.1, C-7, 7.22): the shapes the webhook handler, the worker and the sender share with the database.

export type Channel = "sms" | "whatsapp" | "email";

/** The columns of app.templates the sender needs, as api.svc_claim_sends returns them. */
export type TemplateView = {
  id: string;
  code: string;
  name: string;
  channel: Channel;
  language: "en" | "hi";
  category: "marketing" | "utility" | "authentication";
  subject: string | null;
  body: string;
  variable_count: number;
  dlt_template_id: string | null;
  dlt_header: string | null;
  dlt_category: "promotional" | "service_implicit" | "service_explicit" | "transactional" | null;
  wa_template_name: string | null;
  wa_approval_status: "draft" | "submitted" | "approved" | "rejected" | "paused" | null;
  system_use: string | null;
};

/** One send the database handed out. Byte columns are hex without a prefix. */
export type ClaimedSend = {
  id: string;
  channel: Channel;
  purpose: string;
  lead_id: string | null;
  conversation_id: string | null;
  /** What dest_enc, vars_enc and free_text_enc are bound to: the profile for a templated send, the conversation for a reply. */
  subject_id: string;
  /** The profile's enquiry reference, for the {{ref}} slot of the text; null for a send that has no profile. */
  enquiry_ref: string | null;
  /** The application this reminder is for (left unfinished, or its fee unpaid), for the {{resume}} slot; null or absent for every other send. */
  resume_application_id?: string | null;
  dest_enc: string;
  vars_enc: string | null;
  free_text_enc: string | null;
  attempts: number;
  template: TemplateView | null;
};

/** What a provider's webhook says, in one shape, whichever provider it is. */
export type ParsedEvent =
  | { kind: "message"; channel: "whatsapp" | "sms"; eventId: string; messageId: string; from: string; text: string; occurredAt: string }
  | { kind: "status"; channel: Channel; eventId: string; messageId: string; status: "sent" | "delivered" | "read" | "failed"; failureCode?: string };

export type RawEvent = { id: string; provider: Channel; event_id: string; kind: "message" | "status"; phone_bidx: string | null; payload_enc: string; attempts: number };

export const fieldNames = {
  event: "inbound_event",
  phone: "phone",
  email: "email",
  vars: "message_vars",
  text: "message_text",
  body: "message_body",
} as const;
