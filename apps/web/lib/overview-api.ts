import type { SessionData } from "@newage/core/auth";
import { api } from "./session-server";

// The shapes the Overview functions of the database return (20261220200100_overview.sql, 20261220200200_pilot_metrics.sql), and one typed read for
// each. The write (the pilot baseline) is in the route handler. A refusal comes back as { granted: false, code }, never as an error.
export type OverviewKind = "leads" | "verified" | "contacted" | "qualified" | "unassigned" | "untouched" | "waiting" | "stuck";
export const OVERVIEW_KINDS: readonly OverviewKind[] = ["leads", "verified", "contacted", "qualified", "unassigned", "untouched", "waiting", "stuck"];
export const parseKind = (v: string | undefined): OverviewKind | null => OVERVIEW_KINDS.find((k) => k === v) ?? null;

export type Funnel = { leads: number; verified: number; contacted: number; qualified: number | null };
export type Bottleneck = { code: string; name_en: string; name_hi: string; kind: "open" | "qualified"; waiting: number; median_days: number | null; target_days: number | null; stuck: number | null };
export type Refused = { granted: false; code: string };
export type OverviewData = {
  granted: true;
  as_of: string | null;
  now: string;
  range: { from: string; to: string; days: number };
  can_drill: boolean;
  stages_defined: boolean;
  qualified_defined: boolean;
  current: Funnel;
  previous: Funnel;
  alerts: { untouched: number; unassigned: number };
  // R2-M3: applications left unfinished in the period, and how many of them were sent later.
  drafts: { abandoned: number; recovered: number };
  bottleneck: Bottleneck[];
};
export type DrillRow = {
  lead_id: string; enquiry_ref: string; first_name: string; last_name: string | null; stage: string; stage_name_en: string | null; stage_name_hi: string | null;
  owner_name: string | null; created_at: string; days_in_stage: number | null;
};
export type DrillData = { granted: true; kind: OverviewKind; stage: string | null; range: { from: string; to: string }; total: number; rows: DrillRow[]; as_of: string | null };

export type Status = "met" | "not_met" | "no_data" | "no_baseline" | "too_few";
export type PilotMetrics = {
  granted: true;
  as_of: string | null;
  now: string;
  window: { from: string; to: string; days: number };
  targets: { adoption_pct: number; unassigned_pct: number; first_response_cut_pct: number };
  adoption: { days: { day: string; on_duty: number; active: number; rate: number }[]; days_counted: number; days_at_target: number; days_closed: number; on_duty_now: number; rate: number | null; target_pct: number; status: "met" | "not_met" | "no_data" };
  unassigned: {
    now_total: number; now_unassigned: number; now_share: number | null; peak_share: number | null; peak_at: string | null; peak_unassigned: number | null; peak_total: number | null;
    min_total: number; target_pct: number; status: "met" | "not_met" | "too_few";
  };
  first_response: {
    answered: number; not_answered: number; median_minutes: number | null; baseline: { minutes: number; from: string; to: string; note: string | null; set_at: string | null } | null;
    target_minutes: number | null; target_cut_pct: number; cut_pct: number | null; status: "met" | "not_met" | "no_data" | "no_baseline";
  };
  access: {
    denied_total: number; denied_by_kind: Record<string, number>; denied_by_code: Record<string, number>; repeat_actors: { name: string; count: number }[];
    privileged_total: number; privileged_by_kind: Record<string, number>; break_glass: number;
  } | null;
  access_visible: boolean;
  can_set_baseline: boolean;
};

export const overview = (s: SessionData, from: string, to: string) => api<OverviewData | Refused>(s, "overview", { p_from: from, p_to: to });
export const overviewDrill = (s: SessionData, a: { kind: OverviewKind; stage: string | null; from: string; to: string; limit: number; offset: number }) =>
  api<DrillData | Refused>(s, "overview_drill", { p_kind: a.kind, p_stage: a.stage, p_from: a.from, p_to: a.to, p_limit: a.limit, p_offset: a.offset });
export const pilotMetrics = (s: SessionData) => api<PilotMetrics | Refused>(s, "pilot_metrics", { p_days: 14 });

// ---- the range ------------------------------------------------------------------------------------------------------------------------------

export const RANGES = [7, 30, 90] as const;
export type RangeDays = (typeof RANGES)[number];
export const parseDays = (v: string | undefined): RangeDays => RANGES.find((d) => String(d) === v) ?? 30;

/** Today in India (YYYY-MM-DD), whatever the server's clock zone is. */
export const istToday = (now: Date): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

/** The last `days` days up to and including today in India: from today minus (days - 1). */
export function rangeFor(days: number, now: Date): { from: string; to: string } {
  const to = istToday(now);
  const [y, m, d] = to.split("-").map(Number) as [number, number, number];
  const from = new Date(Date.UTC(y, m - 1, d - (days - 1))).toISOString().slice(0, 10);
  return { from, to };
}

/** A whole-number share of `part` in `whole`, or null when there is no whole to share. */
export const share = (part: number, whole: number): number | null => (whole > 0 ? Math.round((100 * part) / whole) : null);

/** The target days of a stage as typed: blank is no target (null), a whole number from 1 to 365 is a target, anything else is "bad". */
export function parseTargetDays(text: string): number | null | "bad" {
  const t = text.trim();
  if (t === "") return null;
  const n = Number(t);
  return /^\d{1,3}$/.test(t) && n >= 1 && n <= 365 ? n : "bad";
}
