// The Overview functions of PostgREST (api.overview, api.overview_drill, api.pilot_metrics, api.set_pilot_baseline, api.set_stage_target) for the
// end-to-end run, in memory. It mirrors the contracts that supabase/tests/database/{kpi_scope,bottleneck,pilot_metrics}.test.sql prove against the real
// database: who sees which figures, that the leadership viewer and the DPO get figures and no list, that a figure and its list are the same rows,
// that "qualified" is the college's own stage, that a stage with no target has no stuck count, that the baseline is the administrator's and needs a
// real two-week window. It proves nothing about the real database; the pgTAP files do. The adoption and access figures of the pilot report are fixed
// numbers here: the page only has to show them.
import { aal2, freshLeads, has, nameOf, ok, TEAM, type Lead, type LeadsState, type Who } from "./fake-leads";

const D = 86_400_000;
const REFUSED = (code: string) => ok({ granted: false, code });
const RESPONSE = new Set(["call", "whatsapp", "sms", "email"]);
const WIDE = ["DIR", "LDR", "ADM", "DPO"];
// The marketing roles read the figures of the whole college too (report.aggregate), with no list behind them and no pilot report.
const FIGURES = [...WIDE, "MKM", "MKE"];
const KINDS = ["leads", "verified", "contacted", "qualified", "unassigned", "untouched", "waiting", "stuck"];

const istDay = (d: string, plus = 0): number => Date.parse(`${d}T00:00:00+05:30`) + plus * D;
const today = (now: number): string => new Date(now + 330 * 60_000).toISOString().slice(0, 10);

// What the person may count: the college for the wide roles, the team for a team leader, their own leads for a counsellor.
function scope(st: LeadsState, who: Who): Lead[] {
  const live = st.leads.filter((l) => !l.duplicate_of && !l.restricted);
  if (has(who, ...FIGURES)) return live;
  if (has(who, "TL")) return live.filter((l) => l.team_id === TEAM);
  if (has(who, "CNS")) return live.filter((l) => l.owner_id === who.id);
  return [];
}
const canDrill = (who: Who): boolean => has(who, "DIR", "ADM", "TL", "CNS");
const kindOf = (st: LeadsState, code: string): string => st.stages.find((s) => s.code === code)?.kind ?? "open";
const closed = (st: LeadsState, l: Lead): boolean => kindOf(st, l.stage) === "closed";

function firstResponse(st: LeadsState, l: Lead): number | null {
  const mine = new Set([l.id, ...st.leads.filter((x) => x.duplicate_of === l.id).map((x) => x.id)]);
  const at = st.lines.filter((x) => mine.has(x.lead_id) && x.direction === "outbound" && RESPONSE.has(x.kind) && x.actor_kind === "staff").map((x) => Date.parse(x.occurred_at)).sort((a, b) => a - b)[0];
  return at ?? null;
}
function qualifiedAt(st: LeadsState, l: Lead): boolean {
  const codes = st.stages.filter((s) => s.kind === "qualified" && s.active).map((s) => s.code);
  return kindOf(st, l.stage) === "qualified" || st.lines.some((x) => x.lead_id === l.id && x.kind === "stage_change" && codes.includes(String(x.detail?.to)));
}
function enteredAt(st: LeadsState, l: Lead): number {
  const at = st.lines.filter((x) => x.lead_id === l.id && x.kind === "stage_change" && x.detail?.to === l.stage).map((x) => Date.parse(x.occurred_at)).sort((a, b) => b - a)[0];
  return at ?? Date.parse(l.created_at);
}

type Range = { from: number; to: number };
const inRange = (l: Lead, r: Range): boolean => Date.parse(l.created_at) >= r.from && Date.parse(l.created_at) < r.to;
// app.overview_in, for the figures that look at a period and the ones that look at now.
function member(st: LeadsState, l: Lead, kind: string, r: Range, now: number, stage: string | null, target: number | null): boolean {
  switch (kind) {
    case "leads": return inRange(l, r);
    case "verified": return inRange(l, r) && l.verified;
    case "contacted": return inRange(l, r) && firstResponse(st, l) !== null;
    case "qualified": return inRange(l, r) && qualifiedAt(st, l);
    case "unassigned": return l.owner_id === null && !closed(st, l);
    case "untouched": return firstResponse(st, l) === null && Date.parse(l.created_at) < now - D && !closed(st, l);
    case "waiting": return l.stage === stage && !closed(st, l);
    case "stuck": return l.stage === stage && !closed(st, l) && target !== null && enteredAt(st, l) < now - target * D;
    default: return false;
  }
}
const medianOf = (xs: number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length / 2;
  return s.length % 2 ? (s[(s.length - 1) / 2] as number) : ((s[m - 1] as number) + (s[m] as number)) / 2;
};

function rangeOf(a: Record<string, unknown>, now: number): { range: Range; days: number; fromDay: string; toDay: string } | null {
  const toDay = typeof a.p_to === "string" ? a.p_to : today(now);
  const fromDay = typeof a.p_from === "string" ? a.p_from : today(now);
  const from = istDay(fromDay);
  const to = istDay(toDay, 1);
  const days = Math.round((to - from) / D);
  if (!(from < to) || days > 366) return null;
  return { range: { from, to }, days, fromDay, toDay };
}

function overview(st: LeadsState, who: Who, a: Record<string, unknown>, now: number) {
  const r = rangeOf(a, now);
  if (!r) return REFUSED("bad_range");
  const mine = scope(st, who);
  const count = (kind: string, range: Range) => mine.filter((l) => member(st, l, kind, range, now, null, null)).length;
  const before: Range = { from: r.range.from - r.days * D, to: r.range.from };
  const defined = st.stages.some((s) => s.kind === "qualified" && s.active);
  const funnel = (range: Range) => ({ leads: count("leads", range), verified: count("verified", range), contacted: count("contacted", range), qualified: defined ? count("qualified", range) : null });
  const bottleneck = st.stages
    .filter((s) => s.active && (s.kind === "open" || s.kind === "qualified"))
    .map((s) => {
      const waiting = mine.filter((l) => member(st, l, "waiting", r.range, now, s.code, null));
      const days = medianOf(waiting.map((l) => (now - enteredAt(st, l)) / D));
      const target = s.target_days ?? null;
      const stuck = target === null ? null : mine.filter((l) => member(st, l, "stuck", r.range, now, s.code, target)).length;
      const row = { code: s.code, name_en: s.name_en, name_hi: s.name_hi, kind: s.kind, waiting: waiting.length, median_days: days === null ? null : Math.round(days * 10) / 10, target_days: target, stuck };
      return { row, position: s.position };
    })
    .sort((x, y) => (y.row.stuck ?? -1) - (x.row.stuck ?? -1) || y.row.waiting - x.row.waiting || x.position - y.position)
    .map((x) => x.row);
  return ok({
    granted: true, as_of: new Date(now - 5 * 60_000).toISOString(), now: new Date(now).toISOString(), range: { from: r.fromDay, to: r.toDay, days: r.days }, can_drill: canDrill(who),
    stages_defined: st.stages.some((s) => s.active), qualified_defined: defined, drafts: st.overview.drafts ?? { abandoned: 0, recovered: 0 }, current: funnel(r.range), previous: funnel(before),
    alerts: { untouched: count("untouched", r.range), unassigned: count("unassigned", r.range) }, bottleneck,
  });
}

function drill(st: LeadsState, who: Who, a: Record<string, unknown>, now: number) {
  if (!canDrill(who)) return REFUSED("no_drill");
  const kind = String(a.p_kind);
  if (!KINDS.includes(kind)) return REFUSED("bad_kind");
  const r = rangeOf(a, now);
  if (!r) return REFUSED("bad_range");
  const stage = typeof a.p_stage === "string" ? a.p_stage : null;
  let target: number | null = null;
  if (kind === "waiting" || kind === "stuck") {
    const s = st.stages.find((x) => x.code === stage && x.active && (x.kind === "open" || x.kind === "qualified"));
    if (!s) return REFUSED("bad_stage");
    target = s.target_days ?? null;
  }
  const all = scope(st, who).filter((l) => member(st, l, kind, r.range, now, stage, target));
  const perStage = kind === "waiting" || kind === "stuck";
  all.sort((x, y) => (perStage ? enteredAt(st, x) - enteredAt(st, y) : 0) || Date.parse(y.created_at) - Date.parse(x.created_at) || x.enquiry_ref.localeCompare(y.enquiry_ref));
  const limit = Math.min(Math.max(Number(a.p_limit ?? 50), 1), 200);
  const offset = Math.max(Number(a.p_offset ?? 0), 0);
  return ok({
    granted: true, kind, stage, range: { from: r.fromDay, to: r.toDay }, total: all.length, as_of: new Date(now - 5 * 60_000).toISOString(),
    rows: all.slice(offset, offset + limit).map((l) => ({
      lead_id: l.id, enquiry_ref: l.enquiry_ref, first_name: l.first_name, last_name: l.last_name, stage: l.stage,
      stage_name_en: st.stages.find((s) => s.code === l.stage)?.name_en ?? null, stage_name_hi: st.stages.find((s) => s.code === l.stage)?.name_hi ?? null,
      owner_name: nameOf(l.owner_id), created_at: l.created_at, days_in_stage: Math.round(((now - enteredAt(st, l)) / D) * 10) / 10,
    })),
  });
}

function pilot(st: LeadsState, who: Who, now: number) {
  if (!has(who, ...WIDE)) return REFUSED("not_permitted");
  const live = st.leads.filter((l) => !l.duplicate_of && !l.restricted);
  const unassigned = live.filter((l) => l.owner_id === null).length;
  // The fortnight ends at the start of today (India), so an enquiry made today is in no figure of it.
  const window: Range = { from: istDay(today(now), -14), to: istDay(today(now)) };
  // Every enquiry made in it counts: an answered one at the minutes it took, one not yet answered at its wait so far (app.pilot_metrics_impl).
  const inWindow = live.filter((l) => Date.parse(l.created_at) >= window.from && Date.parse(l.created_at) < window.to);
  const waits = inWindow.map((l) => ({ answered: firstResponse(st, l) !== null, minutes: ((firstResponse(st, l) ?? now) - Date.parse(l.created_at)) / 60_000 }));
  const median = medianOf(waits.map((w) => w.minutes));
  const answered = waits.filter((w) => w.answered).length;
  const notAnswered = waits.length - answered;
  const b = st.overview.baseline;
  const target = b ? Math.round(b.minutes * 5) / 10 : null;
  const status = !b ? "no_baseline" : median === null ? "no_data" : median <= (target as number) ? "met" : "not_met";
  const access = has(who, "DIR", "ADM", "DPO")
    ? { denied_total: 7, denied_by_kind: { overview: 3, pilot_metrics: 4 }, denied_by_code: { not_permitted: 6, mfa_required: 1 }, repeat_actors: [{ name: "Tc", count: 4 }], privileged_total: 2, privileged_by_kind: { break_glass: 1, export: 1 }, break_glass: 1 }
    : null;
  return ok({
    granted: true, as_of: new Date(now - 5 * 60_000).toISOString(), now: new Date(now).toISOString(), window: { from: today(now - 14 * D), to: today(now - D), days: 14 },
    targets: { adoption_pct: 90, unassigned_pct: 1, first_response_cut_pct: 50 },
    adoption: {
      days: [{ day: today(now - 3 * D), on_duty: 2, active: 2, rate: 100 }, { day: today(now - 2 * D), on_duty: 3, active: 3, rate: 100 }, { day: today(now - D), on_duty: 3, active: 2, rate: 66.7 }],
      days_counted: 3, days_at_target: 2, days_closed: 9, on_duty_now: 3, rate: 87.5, target_pct: 90, status: "not_met",
    },
    unassigned: {
      now_total: live.length, now_unassigned: unassigned, now_share: live.length ? Math.round((10000 * unassigned) / live.length) / 100 : null, peak_share: null, peak_at: null, peak_unassigned: null, peak_total: null,
      min_total: 100, target_pct: 1, status: "too_few",
    },
    first_response: {
      answered, not_answered: notAnswered, median_minutes: median === null ? null : Math.round(median * 10) / 10,
      baseline: b ? { minutes: b.minutes, from: b.from, to: b.to, note: b.note, set_at: b.set_at } : null, target_minutes: target, target_cut_pct: 50,
      cut_pct: b && median !== null ? Math.round(100 * (1 - median / b.minutes)) : null, status,
    },
    access, access_visible: access !== null, can_set_baseline: has(who, "ADM"),
  });
}

function setBaseline(st: LeadsState, who: Who, a: Record<string, unknown>, now: number) {
  if (!has(who, "ADM") || !aal2(who)) return ok({ saved: false, code: "not_permitted" });
  if (a.p_minutes === null || a.p_minutes === undefined) {
    st.overview.baseline = null;
    return ok({ saved: true, cleared: true });
  }
  const minutes = Number(a.p_minutes);
  const from = String(a.p_from ?? "");
  const to = String(a.p_to ?? "");
  if (!(minutes > 0) || minutes > 100_000) return ok({ saved: false, code: "bad_minutes" });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) return ok({ saved: false, code: "bad_dates" });
  if (to > today(now)) return ok({ saved: false, code: "future" });
  if (Math.round((istDay(to) - istDay(from)) / D) < 13) return ok({ saved: false, code: "short_window" });
  const note = typeof a.p_note === "string" && a.p_note.trim() ? a.p_note.trim() : null;
  if (note && note.length > 200) return ok({ saved: false, code: "bad_note" });
  st.overview.baseline = { minutes: Math.round(minutes * 10) / 10, from, to, note, set_at: new Date(now).toISOString() };
  return ok({ saved: true, cleared: false });
}

export function overviewRpc(st: LeadsState, name: string, a: Record<string, unknown>, who: Who, now: number): { status: number; data: unknown } | null {
  switch (name) {
    case "overview":
      if (!aal2(who)) return REFUSED("mfa_required");
      return has(who, ...FIGURES, "TL", "CNS") ? overview(st, who, a, now) : REFUSED("not_permitted");
    case "overview_drill":
      if (!aal2(who)) return REFUSED("mfa_required");
      return has(who, ...WIDE, "TL", "CNS") ? drill(st, who, a, now) : REFUSED("not_permitted");
    case "pilot_metrics":
      return aal2(who) ? pilot(st, who, now) : REFUSED("mfa_required");
    case "set_pilot_baseline":
      return setBaseline(st, who, a, now);
    case "set_stage_target": {
      if (!has(who, "ADM") || !aal2(who)) return ok({ saved: false, code: "not_permitted" });
      const days = a.p_days === null || a.p_days === undefined ? null : Number(a.p_days);
      if (days !== null && !(days >= 1 && days <= 365)) return ok({ saved: false, code: "bad_target" });
      const s = st.stages.find((x) => x.id === a.p_stage_id);
      if (!s) return ok({ saved: false, code: "not_found" });
      s.target_days = days;
      return ok({ saved: true });
    }
    default:
      return null;
  }
}

// A seeded Overview: targets on the two open stages (the real defaults have none), a first call on two profiles, and the second one moved to Contacted three
// days ago. With the seven profiles of the fake list that gives six waiting in New past 2 days.
export function seedOverview(st: LeadsState): void {
  st.overview.drafts = { abandoned: 8, recovered: 3 };
  for (const s of st.stages) s.target_days = s.code === "new" ? 2 : s.code === "contacted" ? 5 : null;
  const t = Date.now();
  const line = (lead: Lead, kind: string, at: number, extra: Partial<LeadsState["lines"][number]> = {}) =>
    st.lines.push({ id: `seed-${st.lines.length}`, lead_id: lead.id, kind, direction: kind === "call" ? "outbound" : null, outcome: null, duration_seconds: null, body_enc: null, detail: null, actor_id: lead.owner_id, actor_kind: "staff", occurred_at: new Date(at).toISOString(), ...extra });
  const [one, two] = st.leads;
  if (one) line(one, "call", Date.parse(one.created_at) + 10 * 60_000);
  if (two) {
    line(two, "call", Date.parse(two.created_at) + 20 * 60_000);
    line(two, "stage_change", t - 3 * D, { detail: { from: "new", to: "contacted" } });
  }
}

// The same college with no enquiry at all (and its default stages, with the targets the seed sets): a period in which nobody has enquired.
export function emptyOverview(st: LeadsState): void {
  const fresh = freshLeads();
  st.leads = [];
  st.lines = [];
  st.stages = fresh.stages;
  st.overview.baseline = null;
  seedOverview(st);
  delete st.overview.drafts;
}
