import type { SessionData } from "@newage/core/auth";
import { api } from "./session-server";

// The shapes the privacy functions of the database return, and one typed call for each read. Writes go through the route handlers
// under app/staff/privacy and app/account/privacy, which call the api functions by name.

export type Kpis = {
  open_requests: number; due_in_14_days: number; overdue: number; median_days_to_close: number | null;
  withdrawals_by_purpose: Record<string, number>; erasures_awaiting_second: number; withdrawals_not_applied: number | null;
  parent_starts_not_completed: number | null; profiles_frozen_by_verified_dob: number | null;
};
export type RequestRow = {
  id: string; kind: string; lead_id: string; enquiry_ref: string; status: string; raised_by: string; verification_method: string;
  received_at: string; due_at: string; outcome: string | null; closed_at: string | null; first_approved_at: string | null;
  details_enc: string | null; response_enc: string | null; actions_taken: string[];
  /** Whether a legal hold stands on the person: told to the DPO only, null for anyone else. */
  legal_hold?: boolean | null;
};
export type Retention = { floor_days: number; policies: { rule_key: string; period_days: number | null }[] };
export type Approval = { request_id: string; enquiry_ref: string; raised_by: string; received_at: string; due_at: string; first_approved_at: string | null; first_approver_name: string | null; profiles: number; legal_hold: boolean };
export type MyProfile = {
  lead_id: string; enquiry_ref: string; first_name: string | null; relation: string; can_withdraw: boolean; contact_masked: string | null;
  // "superseded": the handover at 18 retired what a parent agreed to for the person (R1-M7). It is not in force and there is nothing to withdraw.
  consents: { purpose: string; state: "given" | "withdrawn" | "superseded"; since: string; notice_version: number; given_by?: string | null; superseded_at?: string | null; label: Record<string, string | null> }[];
};

export async function privacyKpis(s: SessionData): Promise<Kpis | null> {
  const r = await api<{ granted: boolean; kpis?: Kpis }>(s, "privacy_kpis");
  return r.granted && r.kpis ? r.kpis : null;
}
// The ones still waiting come first, so a list of 200 never loses an open request behind closed ones.
export const privacyRequests = (s: SessionData, status?: string) => api<RequestRow[]>(s, "list_privacy_requests", { p_status: status ?? null, p_limit: 200 });
/** One request by its id, however old. null when there is none the person may read. */
export async function privacyRequest(s: SessionData, id: string): Promise<RequestRow | null> {
  const rows = await api<RequestRow[]>(s, "list_privacy_requests", { p_status: null, p_limit: 1, p_id: id });
  return Array.isArray(rows) ? (rows[0] ?? null) : null;
}
export async function retention(s: SessionData): Promise<Retention | null> {
  const r = await api<{ granted: boolean } & Retention>(s, "list_retention_policies");
  return r.granted ? { floor_days: r.floor_days, policies: r.policies } : null;
}
export async function erasureApprovals(s: SessionData): Promise<Approval[] | null> {
  const r = await api<{ granted: boolean; approvals?: Approval[] }>(s, "list_erasure_approvals");
  return r.granted ? (r.approvals ?? []) : null;
}
export const myPrivacyProfiles = (s: SessionData) => api<MyProfile[]>(s, "my_privacy_profiles");
