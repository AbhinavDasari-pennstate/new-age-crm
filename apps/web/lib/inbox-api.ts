import type { SessionData } from "@newage/core/auth";
import { api } from "./session-server";

// The shapes the inbox functions of the database return (20261219800100_inbox.sql), and one typed read for each. The writes are in the route
// handler. Every timestamp is the database's: the page asks the database what time it is (`now`, `server_now`) and counts from that, so a
// wrong clock on a phone or a server can never keep a closed window open.
export type InboxFilter = "all" | "unread" | "closing" | "mine" | "unknown";
export const INBOX_FILTERS: readonly InboxFilter[] = ["all", "unread", "closing", "mine", "unknown"];

export type InboxRow = {
  id: string; channel: "whatsapp" | "sms"; phone_masked: string; unknown: boolean; candidates: number;
  selected_lead_id: string | null; selected_name: string | null; selected_ref: string | null;
  assigned_to: string | null; assigned_name: string | null; unread_count: number; last_inbound_at: string; window_closes_at: string | null; window_open: boolean;
  awaiting_reply: boolean; answerable: boolean; last_at: string; last_direction: string | null; last_body_enc: string | null; server_now: string;
};

export type ThreadConversation = {
  id: string; channel: "whatsapp" | "sms"; phone_masked: string; unknown: boolean; assigned_to: string | null; assigned_name: string | null;
  selected_lead_id: string | null; effective_lead_id: string | null; needs_pick: boolean; other_profiles: number; unread_count: number;
  last_inbound_at: string; window_closes_at: string | null; window_open: boolean; free_text_block: string | null; template_block: string | null; awaiting_reply: boolean;
};
export type ThreadCandidate = { id: string; name: string; enquiry_ref: string; stage: string; selected: boolean };
export type ThreadMessage = {
  id: string; direction: "inbound" | "outbound" | null; kind: string; body_enc: string | null; delivery_status: string | null; failure_code: string | null; template_name: string | null;
  occurred_at: string; actor_name: string | null; lead_id: string | null; lead_name: string | null; lead_ref: string | null; lead_hidden: boolean; picked: boolean;
};
export type ThreadPending = { id: string; status: "queued" | "sending" | "failed" | "cancelled"; cancel_code: string | null; created_at: string; template_name: string | null; text_enc: string | null; queued_by_name: string | null };
export type InboxThread = { now: string; conversation: ThreadConversation; candidates: ThreadCandidate[]; messages: ThreadMessage[]; pending: ThreadPending[] };
export type InboxSummary = { now: string; unread: number; closing: number; first_reply_minutes: number | null; replied_today: number };
export type Assignee = { id: string; name: string };

export const parseFilter = (v: string | undefined): InboxFilter => INBOX_FILTERS.find((f) => f === v) ?? "all";

export const listConversations = (s: SessionData, filter: InboxFilter) => api<InboxRow[]>(s, "list_conversations", { p_filter: filter, p_limit: 100 });
export const conversationThread = (s: SessionData, id: string) => api<InboxThread | null>(s, "conversation_thread", { p_conversation_id: id });
export const inboxSummary = (s: SessionData) => api<InboxSummary | null>(s, "inbox_summary");
// The count beside Inbox in the navigation: the unread threads this person may open, never more than 100 (the page itself counts every one).
export const inboxUnreadCount = (s: SessionData) => api<number | null>(s, "inbox_unread_count");
export const conversationAssignees = (s: SessionData, id: string) => api<Assignee[]>(s, "conversation_assignees", { p_conversation_id: id });
