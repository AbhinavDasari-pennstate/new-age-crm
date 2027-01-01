// The lead functions of PostgREST (api.*) for the end-to-end run, in memory. It mirrors the contracts that
// supabase/tests/database/*.test.sql prove against the real database: who sees which lead, that a write needs a
// second factor, that a minor stores nothing, that every write leaves a timeline line and an audit row, that a
// merged lead leaves the lists. It proves nothing about the real database; the pgTAP files do.
// Notes arrive as ciphertext from the app and go back out unchanged, as they do in the real tables.
import { randomUUID } from "node:crypto";
import type { FakeConversation } from "./fake-inbox";

export type Who = { id: string; name: string; roles: string[]; aal: string };
export type Lead = {
  id: string; enquiry_ref: string; first_name: string; last_name: string | null; phone_masked: string; email_masked: string | null; state: string | null; city: string | null;
  source: string; stage: string; sub_reason: string | null; owner_id: string | null; team_id: string | null; programme_ids: string[]; verified: boolean;
  created_at: string; last_activity_at: string | null; duplicate_of: string | null; merged_at: string | null; phone_bidx: string; not_duplicates: string[]; phone_enc: string | null; email_enc?: string | null;
  // R1-M12: an erasure the director approved restricts the profile at once (so does the freeze of a profile under 18); a restricted profile is in no
  // list and no search, and no thread of its number is anyone's (R1-M11).
  restricted?: boolean;
  // Channels (and marketing_<channel>) this person agreed to be contacted on; the real check reads the consent ledger per number.
  optIn: string[];
};
export type Line = { id: string; lead_id: string; kind: string; direction: string | null; outcome: string | null; duration_seconds: number | null; body_enc: string | null; detail: Record<string, unknown> | null; actor_id: string | null; actor_kind: string; occurred_at: string; delivery_status?: string | null; failure_code?: string | null; template_name?: string | null };
export type Task = { id: string; lead_id: string; due_at: string; status: "open" | "done" | "cancelled"; assignee_id: string | null; note_enc: string | null; completed_at: string | null; kind?: string };
export type Stage = { id: string; code: string; name_en: string; name_hi: string; position: number; kind: "open" | "qualified" | "closed"; sub_reasons: { code: string; name_en: string; name_hi: string }[]; active: boolean; target_days?: number | null };
type Rule = { id: string; name: string; team_id: string; programme_ids: string[]; priority: number; active: boolean };
type View = { id: string; name: string; filters: Record<string, string>; team_id: string | null; owner_id: string };
export type Tpl = {
  id: string; code: string; name: string; channel: "sms" | "whatsapp" | "email"; language: "en" | "hi"; category: "marketing" | "utility" | "authentication"; subject: string | null; body: string;
  variable_count: number; consent_purpose: string; dlt_template_id: string | null; dlt_header: string | null; dlt_category: string | null; wa_template_name: string | null;
  wa_approval_status: string | null; system_use: string | null; active: boolean;
};
export type Send = { id: string; lead_id: string; channel: string; template_id: string; status: "queued" | "sending" | "sent" | "failed" | "cancelled"; cancel_code: string | null; created_at: string; queued_by: string; vars_enc: string | null };
export type Audit = { action: string; table: string; row_id: string | null; detail: Record<string, unknown> };

export const TEAM = "00000000-0000-4000-8000-0000000001a1";
// The two programmes of the catalogue the fake backend serves (list_programmes answers from fake-backend.ts).
export const PROG_PHYSICS = "33333333-3333-4333-8333-000000000001";
export const PROG_ENGLISH = "33333333-3333-4333-8333-000000000002";
export const COUNSELLOR = "00000000-0000-4000-8000-0000000000a3"; // Ravi, who signs in
export const COUNSELLOR2 = "00000000-0000-4000-8000-0000000000a4"; // Meera, who does not
const NAMES: Record<string, string> = { "00000000-0000-4000-8000-0000000000a1": "Asha Admin", [COUNSELLOR]: "Ravi Counsellor", [COUNSELLOR2]: "Meera Counsellor" };
const DEFAULT_STAGES: Omit<Stage, "id">[] = [
  { code: "new", name_en: "New", name_hi: "नई", position: 10, kind: "open", sub_reasons: [], active: true },
  { code: "contacted", name_en: "Contacted", name_hi: "संपर्क हुआ", position: 20, kind: "open", sub_reasons: [{ code: "interested", name_en: "Interested", name_hi: "रुचि है" }, { code: "call_back", name_en: "Call back later", name_hi: "बाद में फ़ोन करें" }], active: true },
  { code: "qualified", name_en: "Qualified", name_hi: "योग्य", position: 30, kind: "qualified", sub_reasons: [], active: true },
  { code: "lost", name_en: "Lost", name_hi: "खोया", position: 90, kind: "closed", sub_reasons: [{ code: "fees", name_en: "Fees too high", name_hi: "फ़ीस ज़्यादा है" }, { code: "chose_other", name_en: "Chose another college", name_hi: "दूसरा कॉलेज चुना" }], active: true },
];

// What My Day, the rules, push and imports keep (fake-myday.ts).
export type MyDayState = {
  // R2-M3: what My Day reads from an application and an offer, by lead: when a draft was last touched, when a fee is due.
  facts: Record<string, { draft_since?: string; fee_due_at?: string }>;
  nba: { version: number; rules: { code: string; enabled: boolean }[]; params: Record<string, number>; note: string | null; published_at: string; published_by: string }[];
  dismissals: { lead_id: string; staff_id: string; rule: string; version: number; reason: string; at: string }[];
  pushes: { endpoint: string; staff_id: string; p256dh: string; auth: string; lang: string }[];
  imports: { id: string; source: string; consent_basis: string; status: string; rows: number; to_create: number; created: number; dropped_dob: number; duplicates: number; errors: number; without_consent: number; created_at: string; finished_at: string | null; by: string; error_rows: { row: number; reason: string }[] }[];
};
export type LeadsState = { overview: { baseline: { minutes: number; from: string; to: string; note: string | null; set_at: string } | null; drafts?: { abandoned: number; recovered: number } }; leads: Lead[]; lines: Line[]; tasks: Task[]; stages: Stage[]; rules: Rule[]; views: View[]; audit: Audit[]; ref: number; templates: Tpl[]; sends: Send[]; inbound: Record<string, unknown>[]; myday: MyDayState; inbox: { conversations: FakeConversation[] } };

const ago = (ms: number): string => new Date(Date.now() - ms).toISOString();
const H = 3600_000;
export function freshLeads(): LeadsState {
  const mk = (n: number, first: string, last: string, over: Partial<Lead> = {}): Lead => ({
    id: `00000000-0000-4000-8000-00000000${String(n).padStart(4, "0")}`, enquiry_ref: `NA-26-${String(n).padStart(6, "0")}`, first_name: first, last_name: last, phone_masked: `98xxxxxx${String(10 + n)}`,
    email_masked: null, state: "Kerala", city: "Kochi", source: "walk-in", stage: "new", sub_reason: null, owner_id: null, team_id: null, programme_ids: [PROG_PHYSICS], verified: true,
    created_at: ago((9 - n) * 30 * H), last_activity_at: null, duplicate_of: null, merged_at: null, phone_bidx: `bidx-${n}`, not_duplicates: [], phone_enc: null, optIn: [], ...over,
  });
  const leads = [
    mk(1, "Asha", "Rao", { owner_id: COUNSELLOR, team_id: TEAM, optIn: ["whatsapp", "sms"] }),
    mk(2, "Vikram", "Shah", { owner_id: COUNSELLOR, team_id: TEAM, stage: "contacted", sub_reason: "interested", last_activity_at: ago(2 * H) }),
    mk(3, "Neha", "Iyer", { phone_bidx: "bidx-dup" }),
    mk(4, "Neha", "Iyer", { owner_id: COUNSELLOR2, team_id: TEAM, phone_bidx: "bidx-dup", source: "call" }),
    mk(5, "Imran", "Khan"),
    mk(6, "Divya", "Menon", { programme_ids: [PROG_ENGLISH] }),
    mk(7, "Karan", "Patel"),
  ];
  const tpl = (code: string, over: Partial<Tpl>): Tpl => ({
    id: randomUUID(), code, name: code, channel: "whatsapp", language: "en", category: "utility", subject: null, body: "", variable_count: 0, consent_purpose: "counselling_contact", dlt_template_id: null, dlt_header: null,
    dlt_category: null, wa_template_name: null, wa_approval_status: null, system_use: null, active: true, ...over,
  });
  const templates = [
    tpl("application_update", { name: "Application update", channel: "whatsapp", body: "Hi {{1}}, your application is {{2}}. Ref {{ref}}", variable_count: 2, wa_template_name: "application_update", wa_approval_status: "approved" }),
    tpl("fee_reminder", { name: "Fee reminder", channel: "sms", body: "Dear {#var#}, your fee is due on {#var#}. Ref {{ref}}", variable_count: 2, dlt_template_id: "1107170000000000002", dlt_header: "NEWAGE", dlt_category: "service_implicit" }),
    tpl("open_day", { name: "Open day invitation", channel: "sms", category: "marketing", body: "Open day on {#var#}. Ref {{ref}} Stop: {{withdraw}}", variable_count: 1, consent_purpose: "marketing_sms" }),
  ];
  return { overview: { baseline: null }, leads, lines: [], tasks: [], stages: DEFAULT_STAGES.map((s) => ({ ...s, id: randomUUID() })), rules: [], views: [], audit: [], ref: 100, templates, sends: [], inbound: [], myday: { facts: {}, nba: [], dismissals: [], pushes: [], imports: [] }, inbox: { conversations: [] } };
}

// The consent ledger's rule as app.consent_withdrawn_at reads it (supabase/tests/database/counselling_withdrawal.test.sql proves the real one): when the
// LATEST row of the purpose on the profile is a withdrawal, the time of it; a later given row, another purpose and no row at all are not one.
export type LedgerRow = { leadId: string; purpose: string; kind: "given" | "withdrawn"; at?: string };
export const withdrawnAtOf = (ledger: readonly LedgerRow[], leadId: string, purpose = "counselling_contact"): string | null => {
  const last = [...ledger].reverse().find((c) => c.leadId === leadId && c.purpose === purpose);
  return last?.kind === "withdrawn" ? (last.at ?? new Date(0).toISOString()) : null;
};
export type WithdrawnAt = (leadId: string) => string | null;

export const ok = (data: unknown) => ({ status: 200, data });
const refuse = (message: string) => ({ status: 403, data: { code: "42501", message } });
export const has = (who: Who, ...r: string[]): boolean => who.roles.some((x) => r.includes(x));
export const aal2 = (who: Who): boolean => who.aal === "aal2";
export const nameOf = (id: string | null): string | null => (id ? (NAMES[id] ?? null) : null);
// R3-M3: marketing reads every lead of the college (masked), adds and imports. They are left out of canSee, so all that hangs on it
// (timeline, follow-ups, contact, edits, sends) is empty or refused for them, as the database does with lead.edit and the pii rights.
export const marketing = (who: Who): boolean => has(who, "MKM", "MKE");
const leadName = (l: Lead): string => [l.first_name, l.last_name].filter(Boolean).join(" ");
const visible = (st: LeadsState, who: Who): Lead[] => st.leads.filter((l) => !l.duplicate_of && !l.restricted && (has(who, "DIR", "ADM", "TL") || marketing(who) || (has(who, "CNS") && l.owner_id === who.id)));
export const canSee = (st: LeadsState, who: Who, id: string): Lead | undefined => st.leads.find((l) => l.id === id && !l.restricted && (has(who, "DIR", "ADM", "TL") || (has(who, "CNS") && l.owner_id === who.id)));
export const survivor = (st: LeadsState, id: string): string => st.leads.find((l) => l.id === id)?.duplicate_of ?? id;
const touch = (st: LeadsState, lead: Lead, who: Who, kind: string, extra: Partial<Line> = {}): Line => {
  const line: Line = { id: randomUUID(), lead_id: lead.id, kind, direction: null, outcome: null, duration_seconds: null, body_enc: null, detail: null, actor_id: who.id, actor_kind: "staff", occurred_at: new Date().toISOString(), ...extra };
  st.lines.push(line);
  lead.last_activity_at = line.occurred_at;
  return line;
};
export const audit = (st: LeadsState, action: string, table: string, row_id: string | null, detail: Record<string, unknown> = {}): void => void st.audit.push({ action, table, row_id, detail });
export const dayStart = (): number => {
  const ist = Date.now() + 330 * 60_000;
  return Math.floor(ist / 86_400_000) * 86_400_000 - 330 * 60_000;
};

function matches(st: LeadsState, who: Who, l: Lead, f: Record<string, string>): boolean {
  const q = (f.q ?? "").toLowerCase();
  if (q && !`${leadName(l)} ${l.enquiry_ref}`.toLowerCase().includes(q)) return false;
  if (f.stage && l.stage !== f.stage) return false;
  if (f.source && l.source !== f.source) return false;
  if (f.state && l.state !== f.state) return false;
  if (f.programme_id && !l.programme_ids.includes(f.programme_id)) return false;
  if (f.team_id && l.team_id !== f.team_id) return false;
  if (f.owner_id === "none" ? l.owner_id !== null : f.owner_id && l.owner_id !== f.owner_id) return false;
  if (f.verified && String(l.verified) !== f.verified) return false;
  const open = st.tasks.filter((t) => survivor(st, t.lead_id) === l.id && t.status === "open");
  if (f.quick === "unassigned" && l.owner_id !== null) return false;
  if (f.quick === "overdue" && !open.some((t) => Date.parse(t.due_at) < Date.now())) return false;
  if (f.quick === "mine" && l.owner_id !== who.id) return false;
  if (f.quick === "untouched" && Date.parse(l.last_activity_at ?? l.created_at) >= Date.now() - 24 * H) return false;
  return true;
}

function row(st: LeadsState, l: Lead) {
  const next = st.tasks.filter((t) => survivor(st, t.lead_id) === l.id && t.status === "open").map((t) => t.due_at).sort()[0] ?? null;
  return { id: l.id, enquiry_ref: l.enquiry_ref, first_name: l.first_name, last_name: l.last_name, phone_masked: l.phone_masked, email_masked: l.email_masked, state: l.state, city: l.city, source: l.source, campaign: null, stage: l.stage, sub_reason: l.sub_reason, owner_id: l.owner_id, owner_name: nameOf(l.owner_id), team_id: l.team_id, programme_ids: l.programme_ids, verified: l.verified, adult: true, created_at: l.created_at, last_activity_at: l.last_activity_at, next_follow_up_at: next };
}

const registered = (t: Tpl): boolean => (t.channel === "sms" ? Boolean(t.dlt_template_id && t.dlt_header && t.dlt_category) : t.channel === "whatsapp" ? t.wa_approval_status === "approved" && Boolean(t.wa_template_name) : true);

function followRow(st: LeadsState, t: Task) {
  const l = st.leads.find((x) => x.id === survivor(st, t.lead_id));
  return { id: t.id, subject_id: t.lead_id, lead_id: l?.id, lead_name: l ? leadName(l) : "", enquiry_ref: l?.enquiry_ref, stage: l?.stage, phone_masked: l?.phone_masked ?? null, due_at: t.due_at, status: t.status, assignee_id: t.assignee_id, assignee_name: nameOf(t.assignee_id), note_enc: t.note_enc, completed_at: t.completed_at, kind: t.kind ?? "follow_up" };
}

// Returns undefined for a name this module does not know, so the caller can answer "no such function".
export function leadRpc(st: LeadsState, name: string, a: Record<string, unknown>, who: Who, withdrawnAt: WithdrawnAt = () => null): { status: number; data: unknown } | undefined {
  const staffOnly = has(who, "DIR", "ADM", "TL", "CNS", "TC", "DPO", "LDR") || marketing(who);
  const writes = new Set(["create_lead", "update_lead", "update_lead_contact", "log_interaction", "schedule_follow_up", "update_follow_up", "change_stage", "assign_leads", "merge_leads", "dismiss_duplicate", "save_view", "delete_saved_view", "seed_default_stages", "save_stage", "save_assignment_rule", "delete_assignment_rule", "export_leads_masked", "read_contact", "reveal", "queue_message", "save_template"]);
  if (!staffOnly) return writes.has(name) ? refuse("permission denied") : undefined;
  const f = (a.p_filters ?? {}) as Record<string, string>;
  const ids = (a.p_lead_ids ?? []) as string[];
  const denied = (code = "not_permitted") => ok({ code });
  const second = (): { status: number; data: unknown } | null => (aal2(who) ? null : ok({ code: "mfa_required" }));

  switch (name) {
    case "search_leads": {
      const all = visible(st, who).filter((l) => matches(st, who, l, f));
      const sort = String(a.p_sort ?? "recent");
      all.sort((x, y) => (sort === "oldest" ? x.created_at.localeCompare(y.created_at) : sort === "name" ? leadName(x).localeCompare(leadName(y)) : sort === "quiet" ? (x.last_activity_at ?? x.created_at).localeCompare(y.last_activity_at ?? y.created_at) : y.created_at.localeCompare(x.created_at)));
      const page = all.slice(Number(a.p_offset ?? 0), Number(a.p_offset ?? 0) + Number(a.p_limit ?? 50));
      return ok(page.map((l) => ({ ...row(st, l), total: a.p_total === false ? -1 : all.length })));
    }
    case "lead_counts": {
      const all = visible(st, who).filter((l) => matches(st, who, l, f));
      const count = (quick: string) => all.filter((l) => matches(st, who, l, { quick })).length;
      return ok({ in_view: all.length, untouched: count("untouched"), overdue: count("overdue"), unassigned: count("unassigned") });
    }
    case "get_lead": {
      const l = marketing(who) ? st.leads.find((x) => x.id === String(a.p_id) && !x.restricted) : canSee(st, who, String(a.p_id));
      if (!l) return ok(null);
      const wide = has(who, "DIR", "ADM", "TL");
      return ok({ ...row(st, l), team_name: l.team_id ? "Counselling A" : null, programmes: l.programme_ids.map((id) => ({ id, name: id === PROG_PHYSICS ? "BSc Physics" : "MA English" })), adult: true, duplicate_of: l.duplicate_of, merged_at: l.merged_at,
        can_edit: aal2(who) && !marketing(who), can_assign: aal2(who) && wide, can_merge: aal2(who) && wide, can_see_contact: aal2(who) && has(who, "CNS", "TL", "DIR"), can_reveal: aal2(who) && has(who, "ADM", "DIR", "DPO", "TL"), contact_withdrawn_at: withdrawnAt(l.id) });
    }
    case "lead_timeline": {
      const id = String(a.p_lead_id);
      if (!canSee(st, who, id)) return ok([]);
      const mine = new Set([id, ...st.leads.filter((l) => l.duplicate_of === id).map((l) => l.id)]);
      const out = st.lines.filter((x) => mine.has(x.lead_id)).sort((x, y) => y.occurred_at.localeCompare(x.occurred_at));
      return ok(out.map((x) => ({ id: x.id, subject_id: x.lead_id, kind: x.kind, direction: x.direction, outcome: x.outcome, duration_seconds: x.duration_seconds, body_enc: x.body_enc, detail: x.detail, actor_id: x.actor_id, actor_name: nameOf(x.actor_id), actor_kind: x.actor_kind, occurred_at: x.occurred_at, delivery_status: x.delivery_status ?? null, failure_code: x.failure_code ?? null, template_name: x.template_name ?? null })));
    }
    case "lead_follow_ups": {
      const id = String(a.p_lead_id);
      if (!canSee(st, who, id)) return ok([]);
      return ok(st.tasks.filter((t) => survivor(st, t.lead_id) === id && t.status !== "cancelled").sort((x, y) => x.due_at.localeCompare(y.due_at)).map((t) => { const r = followRow(st, t); return { id: r.id, subject_id: r.subject_id, due_at: r.due_at, status: r.status, assignee_id: r.assignee_id, assignee_name: r.assignee_name, note_enc: r.note_enc, completed_at: r.completed_at }; }));
    }
    case "list_follow_ups": {
      const mineTasks = st.tasks.filter((t) => canSee(st, who, survivor(st, t.lead_id)));
      const day = dayStart();
      const scope = String(a.p_scope ?? "open");
      const pick = mineTasks.filter((t) => {
        const due = Date.parse(t.due_at);
        if (scope === "overdue") return t.status === "open" && due < Date.now();
        if (scope === "today") return t.status === "open" && due >= day && due < day + 86_400_000;
        if (scope === "upcoming") return t.status === "open" && due >= day + 86_400_000 && due < day + 8 * 86_400_000;
        if (scope === "range") return t.status !== "cancelled" && due >= Date.parse(String(a.p_from)) && due < Date.parse(String(a.p_to));
        return t.status === "open";
      });
      return ok(pick.sort((x, y) => x.due_at.localeCompare(y.due_at)).map((t) => followRow(st, t)));
    }
    case "overdue_follow_ups": return ok(st.tasks.filter((x) => x.status === "open" && Date.parse(x.due_at) < Date.now() && canSee(st, who, survivor(st, x.lead_id))).length);
    case "follow_up_summary": {
      const day = dayStart();
      const t = st.tasks.filter((x) => canSee(st, who, survivor(st, x.lead_id)));
      const open = t.filter((x) => x.status === "open");
      const done = t.filter((x) => x.status === "done");
      return ok({ overdue: open.filter((x) => Date.parse(x.due_at) < Date.now()).length, today: open.filter((x) => Date.parse(x.due_at) >= day && Date.parse(x.due_at) < day + 86_400_000).length, upcoming: open.filter((x) => Date.parse(x.due_at) >= day + 86_400_000 && Date.parse(x.due_at) < day + 8 * 86_400_000).length, done_today: done.filter((x) => Date.parse(x.completed_at ?? "") >= day).length, due_30d: done.length + open.filter((x) => Date.parse(x.due_at) < Date.now()).length, on_time_30d: done.filter((x) => (x.completed_at ?? "") <= x.due_at).length });
    }
    case "list_stages": return ok(st.stages.sort((x, y) => x.position - y.position).map((x) => ({ ...x, target_days: x.target_days ?? null })));
    case "list_assignees": return ok(marketing(who) ? [] : [{ id: COUNSELLOR, name: "Ravi Counsellor", team_id: TEAM, team_name: "Counselling A" }, { id: COUNSELLOR2, name: "Meera Counsellor", team_id: TEAM, team_name: "Counselling A" }]);
    case "list_teams": return ok([{ id: TEAM, name: "Counselling A" }]);
    case "list_saved_views": return ok(st.views.map((v) => ({ ...v, mine: v.owner_id === who.id })));
    case "list_duplicate_pairs": {
      if (!has(who, "DIR", "ADM", "TL")) return ok([]);
      const live = st.leads.filter((l) => !l.duplicate_of && !l.restricted);
      const pairs = [];
      for (const x of live) for (const y of live) {
        if (x.id < y.id && x.phone_bidx === y.phone_bidx && !x.not_duplicates.includes(y.id) && !y.not_duplicates.includes(x.id)) {
          pairs.push({ a_id: x.id, a_name: leadName(x), a_ref: x.enquiry_ref, a_stage: x.stage, a_created_at: x.created_at, a_owner_name: nameOf(x.owner_id), b_id: y.id, b_name: leadName(y), b_ref: y.enquiry_ref, b_stage: y.stage, b_created_at: y.created_at, b_owner_name: nameOf(y.owner_id), reasons: ["phone"], a_has_merged: st.leads.some((m) => m.duplicate_of === x.id), b_has_merged: st.leads.some((m) => m.duplicate_of === y.id) });
        }
      }
      return ok(pairs);
    }
    case "duplicate_summary": {
      const pairs = (leadRpc(st, "list_duplicate_pairs", {}, who)?.data ?? []) as unknown[];
      return ok({ open_pairs: pairs.length, merged_this_week: st.leads.filter((l) => l.merged_at).length });
    }
    case "list_assignment_rules": {
      if (!has(who, "ADM", "DIR")) return ok([]);
      return ok(st.rules.sort((x, y) => x.priority - y.priority).map((r) => ({ ...r, team_name: "Counselling A", members: 2, assigned: st.lines.filter((x) => x.kind === "assignment" && x.actor_kind === "system").length })));
    }

    case "create_lead": {
      if (!has(who, "DIR", "ADM", "TL", "CNS", "TC") && !marketing(who)) return refuse("permission denied");
      const m = second();
      if (m) return m;
      const dob = String(a.p_dob ?? "");
      const years = (Date.now() - Date.parse(`${dob}T00:00:00Z`)) / (365.25 * 86_400_000);
      if (!(years >= 18)) return ok({ created: false, code: "minor" });
      if (!String(a.p_first_name ?? "").trim()) return ok({ created: false, code: "name_required" });
      if (!a.p_phone_bidx && !a.p_email_bidx) return ok({ created: false, code: "contact_required" });
      const id = String(a.p_id);
      st.ref += 1;
      const mine = has(who, "CNS");
      const lead: Lead = { id, enquiry_ref: `NA-26-${String(st.ref).padStart(6, "0")}`, first_name: String(a.p_first_name), last_name: (a.p_last_name as string) ?? null, phone_masked: String(a.p_phone_masked ?? ""), email_masked: (a.p_email_masked as string) ?? null, state: (a.p_state as string) ?? null, city: (a.p_city as string) ?? null, source: String(a.p_source ?? "walk-in"), stage: "new", sub_reason: null, owner_id: mine ? who.id : null, team_id: mine ? TEAM : null, programme_ids: (a.p_programme_ids as string[]) ?? [], verified: false, created_at: new Date().toISOString(), last_activity_at: null, duplicate_of: null, merged_at: null, phone_bidx: String(a.p_phone_bidx ?? ""), not_duplicates: [], phone_enc: (a.p_phone_enc as string) ?? null, optIn: [] };
      st.leads.push(lead);
      touch(st, lead, who, "created");
      audit(st, "insert", "leads", id);
      return ok({ created: true, id, enquiry_ref: lead.enquiry_ref, assigned: mine });
    }
    case "log_interaction": {
      const l = canSee(st, who, String(a.p_lead_id));
      if (!l) return denied("no_access");
      const m = second();
      if (m) return m;
      const line = touch(st, l, who, String(a.p_kind), { direction: (a.p_direction as string) ?? null, outcome: (a.p_outcome as string) ?? null, duration_seconds: (a.p_duration_seconds as number) ?? null, body_enc: (a.p_body_enc as string) ?? null });
      audit(st, "insert", "interactions", line.id, { kind: a.p_kind });
      return ok({ logged: true, id: line.id });
    }
    case "schedule_follow_up": {
      const l = canSee(st, who, String(a.p_lead_id));
      if (!l) return denied("no_access");
      const m = second();
      if (m) return m;
      if (!(Date.parse(String(a.p_due_at)) > 0)) return ok({ scheduled: false, code: "bad_due" });
      const t: Task = { id: randomUUID(), lead_id: l.id, due_at: String(a.p_due_at), status: "open", assignee_id: (a.p_assignee_id as string) ?? who.id, note_enc: (a.p_note_enc as string) ?? null, completed_at: null };
      st.tasks.push(t);
      touch(st, l, who, "follow_up", { detail: { state: "scheduled", due_at: t.due_at } });
      audit(st, "insert", "tasks", t.id);
      return ok({ scheduled: true, id: t.id });
    }
    case "update_follow_up": {
      const t = st.tasks.find((x) => x.id === String(a.p_task_id));
      const l = t ? canSee(st, who, survivor(st, t.lead_id)) : undefined;
      if (!t || !l) return denied("no_access");
      const m = second();
      if (m) return m;
      if (a.p_action === "done") { t.status = "done"; t.completed_at = new Date().toISOString(); } else if (a.p_action === "reschedule") { t.due_at = String(a.p_due_at); } else return ok({ updated: false, code: "bad_action" });
      touch(st, l, who, "follow_up", { detail: { state: a.p_action === "done" ? "done" : "rescheduled" } });
      audit(st, "update", "tasks", t.id);
      return ok({ updated: true });
    }
    case "change_stage": {
      const m = second();
      if (m) return m;
      if (ids.length > 1 && !has(who, "DIR", "ADM", "TL")) return ok({ changed: 0, skipped: ids.length, code: "bulk_not_permitted" });
      const stage = st.stages.find((s) => s.code === a.p_stage && s.active);
      if (!stage) return ok({ changed: 0, skipped: ids.length, code: "unknown_stage" });
      const sub = stage.sub_reasons.length > 0 ? ((a.p_sub_reason as string | null) ?? null) : null;
      if (stage.sub_reasons.length > 0 && !stage.sub_reasons.some((r) => r.code === sub)) return ok({ changed: 0, skipped: ids.length, code: "sub_reason_required" });
      let changed = 0;
      for (const id of ids) {
        const l = canSee(st, who, id);
        if (!l) continue;
        touch(st, l, who, "stage_change", { detail: { from: l.stage, to: stage.code, sub_reason: sub } });
        l.stage = stage.code;
        l.sub_reason = sub;
        audit(st, "update", "leads", l.id, { stage: stage.code, sub_reason: l.sub_reason });
        // As api.change_stage does: a lead that leaves the pipeline takes its open follow-ups with it, and those of the leads merged
        // into it (cancelled, not done).
        if (stage.kind === "closed") {
          for (const t of st.tasks.filter((x) => survivor(st, x.lead_id) === l.id && x.status === "open")) {
            t.status = "cancelled";
            audit(st, "update", "tasks", t.id);
          }
        }
        changed += 1;
      }
      return ok(changed > 0 ? { changed, skipped: ids.length - changed } : { changed: 0, skipped: ids.length, code: "no_access" });
    }
    case "assign_leads": {
      if (!has(who, "DIR", "ADM", "TL")) return denied("not_permitted");
      const m = second();
      if (m) return m;
      const owner = String(a.p_owner_id);
      if (!NAMES[owner]) return ok({ assigned: 0, code: "bad_owner" });
      let n = 0;
      for (const id of ids) {
        const l = canSee(st, who, id);
        if (!l) continue;
        l.owner_id = owner;
        l.team_id = TEAM;
        touch(st, l, who, "assignment", { detail: { to: owner } });
        audit(st, "update", "leads", l.id, { owner_id: owner });
        n += 1;
      }
      return ok(n > 0 ? { assigned: n } : { assigned: 0, code: "no_access" });
    }
    case "update_lead": {
      const l = canSee(st, who, String(a.p_id));
      if (!l) return denied("no_access");
      const m = second();
      if (m) return m;
      const p = a.p_fields as Record<string, unknown>;
      l.first_name = String(p.first_name ?? l.first_name);
      l.last_name = (p.last_name as string) || null;
      l.state = (p.state as string) || null;
      l.city = (p.city as string) || null;
      l.source = String(p.source ?? l.source);
      l.programme_ids = (p.programme_ids as string[]) ?? l.programme_ids;
      audit(st, "update", "leads", l.id);
      return ok({ updated: true });
    }
    case "update_lead_contact": {
      const l = canSee(st, who, String(a.p_id));
      if (!l) return denied("no_access");
      const m = second();
      if (m) return m;
      if (a.p_phone_masked) { l.phone_masked = String(a.p_phone_masked); l.phone_bidx = String(a.p_phone_bidx); l.phone_enc = (a.p_phone_enc as string) ?? null; }
      if (a.p_email_masked) l.email_masked = String(a.p_email_masked);
      audit(st, "update", "lead_contact", l.id, { kind: "contact_edit" });
      return ok({ updated: true });
    }
    case "merge_leads": {
      if (!has(who, "DIR", "ADM", "TL")) return denied("not_permitted");
      const m = second();
      if (m) return m;
      const keep = st.leads.find((l) => l.id === a.p_survivor);
      const dup = st.leads.find((l) => l.id === a.p_duplicate);
      if (!keep || !dup || keep === dup) return ok({ merged: false, code: "bad_selection" });
      // As the database does: a lead that others were merged into is kept, not merged away (a chain would leak the scope of the first).
      if (st.leads.some((l) => l.duplicate_of === dup.id)) return ok({ merged: false, code: "has_merged" });
      dup.duplicate_of = keep.id;
      dup.merged_at = new Date().toISOString();
      keep.programme_ids = [...new Set([...keep.programme_ids, ...dup.programme_ids])];
      touch(st, keep, who, "merge", { detail: { merged_ref: dup.enquiry_ref } });
      audit(st, "update", "leads", dup.id, { duplicate_of: keep.id });
      return ok({ merged: true, survivor: keep.id, duplicate: dup.id });
    }
    case "dismiss_duplicate": {
      if (!has(who, "DIR", "ADM", "TL")) return denied("not_permitted");
      const m = second();
      if (m) return m;
      const x = st.leads.find((l) => l.id === a.p_a);
      if (!x) return ok({ dismissed: false, code: "bad_selection" });
      x.not_duplicates.push(String(a.p_b));
      audit(st, "update", "leads", x.id, { kind: "not_duplicate" });
      return ok({ dismissed: true });
    }
    case "save_view": {
      // The database never keeps the search text in a saved view.
      const filters = { ...((a.p_filters ?? {}) as Record<string, string>) };
      delete filters.q;
      const v: View = { id: randomUUID(), name: String(a.p_name), filters, team_id: a.p_share ? TEAM : null, owner_id: who.id };
      st.views.push(v);
      return ok({ saved: true, id: v.id });
    }
    case "delete_saved_view": st.views = st.views.filter((v) => !(v.id === a.p_id && v.owner_id === who.id)); return ok({ deleted: true });
    case "seed_default_stages": {
      if (!has(who, "ADM")) return ok({ seeded: false, code: "not_permitted" });
      const m = second();
      if (m) return m;
      if (st.stages.length > 0) return ok({ seeded: false, code: "already_has_stages" });
      st.stages = DEFAULT_STAGES.map((s) => ({ ...s, id: randomUUID() }));
      audit(st, "insert", "stages", null);
      return ok({ seeded: true });
    }
    case "save_stage": {
      if (!has(who, "ADM")) return ok({ saved: false, code: "not_permitted" });
      const m = second();
      if (m) return m;
      const s: Stage = { id: (a.p_id as string) ?? randomUUID(), code: String(a.p_code), name_en: String(a.p_name_en), name_hi: String(a.p_name_hi), position: Number(a.p_position), kind: a.p_kind as Stage["kind"], sub_reasons: (a.p_sub_reasons ?? []) as Stage["sub_reasons"], active: a.p_active === true };
      st.stages = [...st.stages.filter((x) => x.id !== s.id), s];
      audit(st, "update", "stages", s.id);
      return ok({ saved: true, id: s.id });
    }
    case "save_assignment_rule": {
      if (!has(who, "ADM")) return ok({ saved: false, code: "not_permitted" });
      const m = second();
      if (m) return m;
      const r: Rule = { id: (a.p_id as string) ?? randomUUID(), name: String(a.p_name), team_id: String(a.p_team_id), programme_ids: (a.p_programme_ids ?? []) as string[], priority: Number(a.p_priority), active: a.p_active === true };
      st.rules = [...st.rules.filter((x) => x.id !== r.id), r];
      audit(st, "update", "assignment_rules", r.id);
      return ok({ saved: true, id: r.id });
    }
    case "delete_assignment_rule": {
      if (!has(who, "ADM")) return ok({ deleted: false, code: "not_permitted" });
      st.rules = st.rules.filter((r) => r.id !== a.p_id);
      audit(st, "delete", "assignment_rules", String(a.p_id));
      return ok({ deleted: true });
    }
    // R1-M10. The same contract as api.list_templates, api.save_template, api.queue_message and api.lead_sends (supabase/tests/database/templates_api.test.sql and send_guards.test.sql).
    case "list_templates": return ok(st.templates.map((t) => ({ ...t, registered: registered(t) })).sort((x, y) => x.channel.localeCompare(y.channel) || x.code.localeCompare(y.code)));
    case "save_template": {
      const m = second();
      if (m) return m;
      if (!has(who, "ADM")) return ok({ saved: false, code: "no_access" });
      const f = (a.p_fields ?? {}) as Record<string, string | boolean>;
      const nz = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
      const body = String(f.body ?? "");
      if (!nz(f.system_use) && !body.includes("{{ref}}")) return ok({ saved: false, code: "needs_reference" });
      if (f.category === "marketing" && !body.includes("{{withdraw}}")) return ok({ saved: false, code: "needs_withdraw_link" });
      if (f.category !== "marketing" && body.includes("{{withdraw}}")) return ok({ saved: false, code: "withdraw_link_not_allowed" });
      const count = f.channel === "sms" ? body.split("{#var#}").length - 1 : new Set(body.match(/\{\{\d+\}\}/g) ?? []).size;
      const bad = (body.match(/\{\{(\d+)\}\}/g) ?? []).some((x) => Number(x.slice(2, -2)) > count);
      if (bad) return ok({ saved: false, code: "bad_variables" });
      const prev = st.templates.find((t) => t.id === a.p_id);
      if (a.p_id && !prev) return ok({ saved: false, code: "not_found" });
      if (prev && (prev.code !== f.code || prev.channel !== f.channel || prev.language !== f.language)) return ok({ saved: false, code: "bad_change" });
      if (!prev && st.templates.some((t) => t.code === f.code && t.language === f.language)) return ok({ saved: false, code: "duplicate" });
      if (f.channel === "sms" && f.category === "marketing" !== (f.dlt_category === "promotional") && nz(f.dlt_category)) return ok({ saved: false, code: "invalid", constraint: "templates_dlt_class" });
      // templates_system_use: the message about documents is a utility text with no values, for application processing.
      const purpose = f.category === "marketing" ? `marketing_${f.channel}` : String(f.consent_purpose || "counselling_contact");
      if (f.system_use === "document_deficiency" && (f.category !== "utility" || purpose !== "application_processing" || count !== 0)) return ok({ saved: false, code: "invalid", constraint: "templates_system_use" });
      const t: Tpl = {
        id: prev?.id ?? randomUUID(), code: String(f.code), name: String(f.name), channel: f.channel as Tpl["channel"], language: f.language as Tpl["language"], category: f.category as Tpl["category"], subject: nz(f.subject), body,
        variable_count: count, consent_purpose: purpose, dlt_template_id: nz(f.dlt_template_id), dlt_header: nz(f.dlt_header), dlt_category: nz(f.dlt_category),
        wa_template_name: nz(f.wa_template_name), wa_approval_status: nz(f.wa_approval_status), system_use: nz(f.system_use), active: f.active !== false,
      };
      st.templates = [...st.templates.filter((x) => x.id !== t.id), t];
      audit(st, prev ? "update" : "insert", "templates", t.id);
      return ok({ saved: true, id: t.id });
    }
    case "queue_message": {
      const m = second();
      if (m) return m;
      const l = canSee(st, who, String(a.p_lead_id));
      const refused = (code: string, kind = "send_refused") => {
        audit(st, "access_denied", "message_sends", String(a.p_lead_id), { kind, code });
        return ok({ queued: false, code });
      };
      if (!l) return refused("no_access", "send");
      const t = st.templates.find((x) => x.id === a.p_template_id);
      if (t && (a.p_var_count !== t.variable_count || (t.variable_count > 0 && !a.p_vars_enc))) return ok({ queued: false, code: "bad_variables" });
      if (!t || !t.active) return refused("template_unavailable");
      if (!registered(t)) return refused("template_unregistered");
      const need = t.category === "marketing" ? `marketing_${t.channel}` : t.channel;
      if (!l.optIn.includes(need)) return refused("no_opt_in");
      const send: Send = { id: randomUUID(), lead_id: l.id, channel: t.channel, template_id: t.id, status: "queued", cancel_code: null, created_at: new Date().toISOString(), queued_by: who.id, vars_enc: (a.p_vars_enc as string | null) ?? null };
      st.sends.push(send);
      audit(st, "insert", "message_sends", send.id);
      return ok({ queued: true, id: send.id });
    }
    case "lead_sends": {
      const l = canSee(st, who, String(a.p_lead_id));
      if (!l || !aal2(who)) return ok([]);
      return ok(st.sends.filter((x) => x.lead_id === l.id).sort((x, y) => y.created_at.localeCompare(x.created_at)).map((x) => ({ id: x.id, channel: x.channel, template_id: x.template_id, template_name: st.templates.find((t) => t.id === x.template_id)?.name ?? null, status: x.status, cancel_code: x.cancel_code, scheduled_at: x.created_at, sent_at: null, created_at: x.created_at, queued_by_name: nameOf(x.queued_by) })));
    }
    case "read_contact": {
      // The everyday read: the holder of the right, on a lead in their scope, with a second factor. One audit row each time.
      const l = canSee(st, who, String(a.p_lead_id));
      if (!l || !aal2(who) || !has(who, "CNS", "TL", "DIR") || a.p_field !== "phone") return ok([{ granted: false, code: l ? "no_value" : "no_access", ciphertext: null }]);
      // The person took back "Contact me about my enquiry": refused after the scope, as the database does, and no read is recorded.
      if (withdrawnAt(l.id)) { audit(st, "access_denied", "lead_contact", l.id, { kind: "contact_read", code: "contact_withdrawn" }); return ok([{ granted: false, code: "contact_withdrawn", ciphertext: null }]); }
      if (!l.phone_enc) return ok([{ granted: false, code: "no_value", ciphertext: null }]);
      audit(st, "privileged_read", "lead_contact", l.id, { kind: "contact_read", field: "phone" });
      return ok([{ granted: true, code: "ok", ciphertext: l.phone_enc }]);
    }
    case "export_leads_masked": {
      if (!has(who, "DIR", "ADM", "DPO", "TL") && !marketing(who)) return ok({ granted: false, code: "not_permitted" });
      const m = second();
      if (m) return m;
      const view = visible(st, who).filter((l) => matches(st, who, l, f));
      // The cap is the database's: a view over it is refused, never cut off.
      if (view.length > Math.min(Number(a.p_limit ?? 1000), 5000)) return ok({ granted: false, code: "too_many" });
      const rows = view.map((l) => ({ enquiry_ref: l.enquiry_ref, first_name: l.first_name, last_name: l.last_name, phone_masked: l.phone_masked, email_masked: l.email_masked, state: l.state, city: l.city, stage: l.stage, created_at: l.created_at }));
      audit(st, "privileged_read", "leads", null, { kind: "export", rows: rows.length });
      return ok({ granted: true, code: "ok", rows });
    }
    default:
      return undefined;
  }
}
