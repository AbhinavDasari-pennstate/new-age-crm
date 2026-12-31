import type { SessionData } from "@newage/core/auth";
import type { ImportReason, RowError } from "@newage/core/imports";
import type { DismissedRule, RuleCode, RuleParams, RuleSet } from "@newage/core/nba";
import { api } from "./session-server";

// The shapes the My Day, Next best action rules and Imports functions of the database return, and one typed call for each read.
// Writes go through the route handlers under app/staff, which call the api functions by name.

export type MyDayRow = {
  lead_id: string; enquiry_ref: string; first_name: string | null; last_name: string | null; phone_masked: string | null; stage: string; programmes: string | null;
  g: 1 | 2 | 3 | 4; next_due_at: string | null; task_id: string | null; last_contact_at: string | null; verified_at: string | null; created_at: string; dismissed: DismissedRule[];
  // When the person took back "Contact me about my enquiry", else null: Call now gives way to a line.
  contact_withdrawn_at: string | null;
  // R2-M3: the kind of the earliest follow-up, when an unfinished application was last touched, and when an unpaid admission fee is due.
  task_kind: string | null; draft_since: string | null; fee_due_at: string | null;
};
export type MyDay = { rules: RuleSet; counts: { overdue: number; today: number; drafts: number; quiet: number }; rows: MyDayRow[] };
export type MySummary = { overdue: number; due_today: number; new_waiting: number; first_response_minutes: number | null };
export type TeamMember = { staff_id: string; name: string; overdue: number; first_response_minutes: number | null };

// null when the caller is not staff or has not finished the second factor.
export const myDay = (s: SessionData, limit = 60) => api<MyDay | null>(s, "my_day", { p_limit: limit });
export const mySummary = (s: SessionData) => api<MySummary | null>(s, "my_day_summary");
export const teamStrip = (s: SessionData) => api<TeamMember[] | null>(s, "team_strip");

export type NbaVersion = { version: number; published_at: string; published_by: string | null; note: string | null; rules: RuleSet["rules"]; params: RuleParams };
export type NbaRules = { active: RuleSet; versions: NbaVersion[] };
export type DismissalCount = { rule: RuleCode; reason: string; version: number; n: number };
export const nbaRules = (s: SessionData) => api<NbaRules | null>(s, "nba_rules");
export const dismissalCounts = (s: SessionData, days = 30) => api<DismissalCount[] | null>(s, "nba_dismissal_counts", { p_days: days });

export type ImportStatus = "uploaded" | "checked" | "importing" | "done" | "failed" | "cancelled";
export type ImportRun = {
  id: string; source: string; consent_basis: "none" | "column" | "signed"; status: ImportStatus; rows: number; to_create: number; created: number; dropped_dob: number;
  duplicates: number; errors: number; without_consent: number; created_at: string; finished_at: string | null; by: string | null;
};
export type ImportDetail = ImportRun & { error_rows: RowError[] };
export const listImports = (s: SessionData) => api<ImportRun[] | null>(s, "list_imports", { p_limit: 30 });
export const getImport = (s: SessionData, id: string) => api<ImportDetail | null>(s, "get_import", { p_id: id });

export type { ImportReason };
