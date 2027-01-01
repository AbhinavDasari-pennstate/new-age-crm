import type { SessionData } from "@newage/core/auth";
import { cache } from "react";
import { api } from "./session-server";

// The shapes the lead functions of the database return, and one typed call for each read. Writes go through the route
// handlers in app/staff/*/action, which call the api functions by name.

export type LeadRow = {
  id: string; enquiry_ref: string; first_name: string | null; last_name: string | null; phone_masked: string | null; email_masked: string | null;
  state: string | null; city: string | null; source: string | null; campaign: string | null; stage: string; sub_reason: string | null;
  owner_id: string | null; owner_name: string | null; team_id: string | null; programme_ids: string[]; verified: boolean; adult: boolean;
  created_at: string; last_activity_at: string | null; next_follow_up_at: string | null; total: number | null; // -1 when the page asked for no count
};
export type LeadCounts = { in_view: number; untouched: number; overdue: number; unassigned: number };
export type LeadDetail = {
  id: string; enquiry_ref: string; first_name: string | null; last_name: string | null; phone_masked: string | null; email_masked: string | null;
  state: string | null; city: string | null; source: string | null; campaign: string | null; stage: string; sub_reason: string | null;
  owner_id: string | null; owner_name: string | null; team_id: string | null; team_name: string | null; programmes: { id: string; name: string }[];
  verified: boolean; adult: boolean; created_at: string; last_activity_at: string | null; duplicate_of: string | null; merged_at: string | null;
  can_edit: boolean; can_assign: boolean; can_merge: boolean; can_see_contact: boolean; can_reveal: boolean;
  // When the person took back "Contact me about my enquiry" (the latest row of the ledger), else null: Call and Reveal give way to a line.
  contact_withdrawn_at: string | null;
};
export type TimelineLine = {
  id: string; subject_id: string; kind: string; direction: string | null; outcome: string | null; duration_seconds: number | null; body_enc: string | null;
  detail: Record<string, unknown> | null; actor_id: string | null; actor_name: string | null; actor_kind: string; occurred_at: string;
  // A message line (R1-M10): where it stands, why it failed, the template it came from.
  delivery_status: string | null; failure_code: string | null; template_name: string | null;
};
export type FollowUpRow = {
  id: string; subject_id: string; lead_id: string; lead_name: string; enquiry_ref: string; stage: string; phone_masked: string | null; due_at: string;
  status: string; assignee_id: string | null; assignee_name: string | null; note_enc: string | null; completed_at: string | null;
  // application_draft and application_fee: the tasks the reminder job made for an unfinished application (R2-M3) and an unpaid fee (R2-M6).
  kind: string;
};
export type LeadFollowUp = Omit<FollowUpRow, "lead_id" | "lead_name" | "enquiry_ref" | "stage" | "phone_masked" | "kind">;
export type FollowUpSummary = { overdue: number; today: number; upcoming: number; done_today: number; due_30d: number; on_time_30d: number };
export type Stage = { id: string; code: string; name_en: string; name_hi: string; position: number; kind: "open" | "qualified" | "closed"; sub_reasons: { code: string; name_en: string; name_hi: string }[]; active: boolean; target_days: number | null };
export type Assignee = { id: string; name: string; team_id: string; team_name: string };
export type Option = { id: string; name: string };
export type SavedView = { id: string; name: string; filters: Record<string, string>; team_id: string | null; owner_id: string; mine: boolean };
export type DuplicatePair = {
  a_id: string; a_name: string; a_ref: string; a_stage: string; a_created_at: string; a_owner_name: string | null;
  b_id: string; b_name: string; b_ref: string; b_stage: string; b_created_at: string; b_owner_name: string | null; reasons: string[];
  // Others were merged into this lead before: it can be kept, but not merged into another.
  a_has_merged: boolean; b_has_merged: boolean;
};
export type DuplicateSummary = { open_pairs: number; merged_this_week: number };
export type AssignmentRule = { id: string; name: string; team_id: string; team_name: string; programme_ids: string[]; priority: number; active: boolean; members: number; assigned: number };

/** One page of leads. The paging total is `counts.in_view` of leadCounts with the same filters: counting twice over 50,000 leads is slow. */
export async function searchLeads(s: SessionData, filters: object, limit: number, offset: number, sort: string): Promise<LeadRow[]> {
  return api<LeadRow[]>(s, "search_leads", { p_filters: filters, p_limit: limit, p_offset: offset, p_sort: sort, p_total: false });
}
export const leadCounts = (s: SessionData, filters: object) => api<LeadCounts | null>(s, "lead_counts", { p_filters: filters });
export const getLead = (s: SessionData, id: string) => api<LeadDetail | null>(s, "get_lead", { p_id: id });
export const leadTimeline = (s: SessionData, id: string) => api<TimelineLine[]>(s, "lead_timeline", { p_lead_id: id, p_limit: 100 });
export const leadFollowUps = (s: SessionData, id: string) => api<LeadFollowUp[]>(s, "lead_follow_ups", { p_lead_id: id });
export const listFollowUps = (s: SessionData, scope: string, from?: string, to?: string) => api<FollowUpRow[]>(s, "list_follow_ups", { p_scope: scope, p_from: from ?? null, p_to: to ?? null, p_limit: 500 });
/** The badge beside Follow-ups. Cached for the request: the Leads page asks for it with its own data, so the nav does not wait for a second round trip. */
export const overdueFollowUps = cache((s: SessionData) => api<number | null>(s, "overdue_follow_ups"));
export const followUpSummary = (s: SessionData) => api<FollowUpSummary | null>(s, "follow_up_summary");
export const listStages = (s: SessionData) => api<Stage[]>(s, "list_stages");
export const listAssignees = (s: SessionData) => api<Assignee[]>(s, "list_assignees");
export const listTeams = (s: SessionData) => api<Option[]>(s, "list_teams");
export const listProgrammes = (s: SessionData) => api<Option[]>(s, "list_programmes");
export const listSavedViews = (s: SessionData) => api<SavedView[]>(s, "list_saved_views");
export const listDuplicatePairs = (s: SessionData) => api<DuplicatePair[]>(s, "list_duplicate_pairs", { p_limit: 100 });
export const duplicateSummary = (s: SessionData) => api<DuplicateSummary | null>(s, "duplicate_summary");
export const listAssignmentRules = (s: SessionData) => api<AssignmentRule[]>(s, "list_assignment_rules");

export const fullName = (l: { first_name: string | null; last_name: string | null }): string => [l.first_name, l.last_name].filter(Boolean).join(" ") || "-";
