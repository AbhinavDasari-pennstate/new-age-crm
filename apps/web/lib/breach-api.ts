import type { SessionData } from "@newage/core/auth";
import type { Clock, NoticeSet } from "@newage/core/breach";
import { api } from "./session-server";

// The shapes the breach, audit and onboarding functions of the database return, and one typed call for each read. Writes go through the route
// handlers under app/staff/breach, app/staff/setup/onboarding, which call the api functions by name.
export type BreachRow = {
  id: string; reference: string; noticed_at: string; is_drill: boolean; status: "open" | "contained" | "closed"; nature: string; data_classes: string[];
  affected_count: number; minors_affected: number; containment: string | null; has_notice: boolean; closed_at: string | null; clocks: Clock[];
};
export type Notification = { id: string; to: string; sent_at: string; via: string; count: number | null; note: string | null };
export type BreachDetail = {
  breach: BreachRow & { notice_items: NoticeSet | null };
  notifications: Notification[];
  affected: { selected: number; notified: number; waiting: number; minors: number };
  sends: { by_channel: Record<string, Record<string, number>>; not_sent: Record<string, number> };
  agreement: { recorded: boolean; hours: number; version: string | null; signed_on: string | null };
  templates: { channel: string; language: string; registered: boolean }[];
};

export async function listBreaches(s: SessionData): Promise<BreachRow[] | null> {
  const r = await api<{ granted: boolean; breaches?: BreachRow[] }>(s, "list_breaches");
  return r.granted ? (r.breaches ?? []) : null;
}
export async function getBreach(s: SessionData, id: string): Promise<BreachDetail | null> {
  const r = await api<{ granted: boolean } & Partial<BreachDetail>>(s, "get_breach", { p_id: id });
  return r.granted && r.breach ? (r as BreachDetail) : null;
}

export type AuditRow = {
  id: number; at: string; actor_kind: "user" | "agent" | "system"; actor_id: string | null; actor_label: string | null; actor_name: string | null; action: string;
  table_name: string | null; row_id: string | null; fields: string[]; reason: string | null; detail: Record<string, unknown>;
};
export type AuditKpis = {
  reveals_today_total: number; reveals_today_top: { actor_id: string | null; name: string | null; label: string | null; count: number }[];
  exports_week: number; refused_today: number; refused_week: number; privileged_reads_week: number; break_glass_week: number;
};
export type AuditFilters = Partial<Record<"actor_kind" | "actor_id" | "action" | "table_name" | "subject" | "detail_kind" | "from" | "to", string>>;
export async function auditSearch(s: SessionData, filters: AuditFilters, before: number | null): Promise<{ rows: AuditRow[]; next: number | null } | null> {
  const r = await api<{ granted: boolean; rows?: AuditRow[]; next_before_id?: number | null; code?: string }>(s, "audit_search", { p_filters: filters, p_limit: 50, p_before_id: before });
  return r.granted ? { rows: r.rows ?? [], next: r.next_before_id ?? null } : null;
}
export async function auditKpis(s: SessionData): Promise<AuditKpis | null> {
  const r = await api<{ granted: boolean } & Partial<AuditKpis>>(s, "audit_kpis");
  return r.granted ? (r as AuditKpis) : null;
}

export type OnboardingItem = { id: "agreement" | "dlt" | "waba_inr" | "cert_in_contact" | "sub_processors"; done: boolean } & Record<string, unknown>;
export type Onboarding = { items: OnboardingItem[]; ready: boolean; finished_at: string | null };
export async function onboarding(s: SessionData): Promise<Onboarding | null> {
  const r = await api<{ granted: boolean } & Partial<Onboarding>>(s, "onboarding_status");
  return r.granted && r.items ? (r as Onboarding) : null;
}
