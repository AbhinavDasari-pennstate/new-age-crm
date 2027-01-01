// My Day, the Next best action rules, staff push and imports (api.my_day ... api.import_*) for the end-to-end run, in memory. Like
// fake-leads.ts it mirrors the contracts that supabase/tests/database/my_day.test.sql and imports_push.test.sql prove against the real
// tables (who sees what, the second factor, the order of the queue, the state machine of an import); it proves nothing about the database.
import { aal2, audit, canSee, dayStart, has, nameOf, ok, survivor, TEAM, type LeadsState, type Task, type WithdrawnAt, type Who } from "./fake-leads";

const D = 86_400_000;
const CONTACT = new Set(["call", "whatsapp", "sms", "email", "visit"]);
const OUTBOUND = new Set(["call", "whatsapp", "sms", "email"]);
const RULES = ["follow_up_overdue", "follow_up_today", "chase_fee", "remind_draft", "call_new", "quiet"];
const PARAMS = ["call_after_hours", "quiet_days", "dismiss_days", "remind_days"];
const REASONS = ["already_done", "wrong_time", "not_relevant", "asked_not_to_contact", "other"];
const DEFAULT = { version: 0, rules: RULES.map((code) => ({ code, enabled: true })), params: { call_after_hours: 2, quiet_days: 3, dismiss_days: 3, remind_days: 3 } };
const IMPORT_REASONS = ["no_adult_dob", "name_missing", "contact_missing", "phone_invalid", "email_invalid", "duplicate_in_file", "already_a_lead", "create_failed", "has_aadhaar"];

const active = (st: LeadsState) => {
  const v = st.myday.nba.at(-1);
  // As app.nba_active: a version that lacks a rule or a setting gets it after its own, on, with the default.
  return v ? { version: v.version, rules: [...v.rules, ...DEFAULT.rules.filter((d) => !v.rules.some((r) => r.code === d.code))], params: { ...DEFAULT.params, ...v.params } } : DEFAULT;
};
const staff = (who: Who): boolean => has(who, "DIR", "ADM", "TL", "CNS", "TC", "DPO", "LDR");
const median = (xs: number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length / 2;
  return Math.round(s.length % 2 ? (s[(s.length - 1) / 2] as number) : ((s[m - 1] as number) + (s[m] as number)) / 2);
};

function contactAt(st: LeadsState, leadId: string): string | null {
  const mine = new Set([leadId, ...st.leads.filter((l) => l.duplicate_of === leadId).map((l) => l.id)]);
  return st.lines.filter((x) => mine.has(x.lead_id) && CONTACT.has(x.kind)).map((x) => x.occurred_at).sort().at(-1) ?? null;
}
function firstOutbound(st: LeadsState, leadId: string): string | null {
  return st.lines.filter((x) => x.lead_id === leadId && x.direction === "outbound" && OUTBOUND.has(x.kind)).map((x) => x.occurred_at).sort()[0] ?? null;
}

function queue(st: LeadsState, who: Who, withdrawnAt: WithdrawnAt) {
  const closed = new Set(st.stages.filter((s) => s.kind === "closed").map((s) => s.code));
  const open = st.tasks.filter((t) => t.status === "open" && t.assignee_id === who.id);
  const rules = active(st);
  const now = Date.now();
  const dayEnd = dayStart() + D;
  const rows = st.leads
    .filter((l) => !l.duplicate_of && !closed.has(l.stage))
    .flatMap((l) => {
      const mineTasks = open.filter((t: Task) => survivor(st, t.lead_id) === l.id).sort((a, b) => a.due_at.localeCompare(b.due_at));
      if (l.owner_id !== who.id && mineTasks.length === 0) return [];
      const next = mineTasks[0]?.due_at ?? null;
      const last = contactAt(st, l.id);
      const on = (code: string) => rules.rules.some((r) => r.code === code && r.enabled);
      const draft = on("remind_draft") ? (st.myday.facts[l.id]?.draft_since ?? null) : null;
      const fee = on("chase_fee") ? (st.myday.facts[l.id]?.fee_due_at ?? null) : null;
      const owes = (fee !== null && Date.parse(fee) < dayEnd + D) || (draft !== null && Date.parse(draft) <= now - rules.params.remind_days * D);
      const g = next && Date.parse(next) < now ? 1 : next && Date.parse(next) < dayEnd ? 2 : owes ? 3 : now - Date.parse(last ?? l.created_at) >= rules.params.quiet_days * D ? 4 : null;
      if (g === null) return [];
      return [{
        lead_id: l.id, enquiry_ref: l.enquiry_ref, first_name: l.first_name, last_name: l.last_name, phone_masked: l.phone_masked, stage: l.stage,
        programmes: l.programme_ids.map((id) => (id.endsWith("1") ? "BSc Physics" : "MA English")).join(", ") || null, g, next_due_at: next, task_id: mineTasks[0]?.id ?? null,
        task_kind: mineTasks[0] ? (mineTasks[0].kind ?? "follow_up") : null, draft_since: draft, fee_due_at: fee,
        last_contact_at: last, verified_at: l.verified ? l.created_at : null, created_at: l.created_at, contact_withdrawn_at: withdrawnAt(l.id),
        dismissed: st.myday.dismissals.filter((d) => d.lead_id === l.id && d.staff_id === who.id && now - Date.parse(d.at) < 31 * D).map((d) => ({ rule: d.rule, at: d.at })),
      }];
    })
    .sort((a, b) => a.g - b.g || (a.next_due_at ?? "\uffff").localeCompare(b.next_due_at ?? "\uffff") || a.created_at.localeCompare(b.created_at) || a.lead_id.localeCompare(b.lead_id));
  return { rules, rows };
}

const importGate = (who: Who): string | null => (!has(who, "DIR", "ADM", "MKM", "MKE") ? "not_permitted" : !aal2(who) ? "mfa_required" : null);

export function mydayRpc(st: LeadsState, name: string, a: Record<string, unknown>, who: Who, withdrawnAt: WithdrawnAt = () => null): { status: number; data: unknown } | undefined {
  const my = st.myday;
  switch (name) {
    case "my_day": {
      if (!staff(who) || !aal2(who)) return ok(null);
      const q = queue(st, who, withdrawnAt);
      const count = (g: number) => q.rows.filter((r) => r.g === g).length;
      return ok({ rules: q.rules, counts: { overdue: count(1), today: count(2), drafts: count(3), quiet: count(4) }, rows: q.rows.slice(0, Number(a.p_limit ?? 60)) });
    }
    case "my_day_summary": {
      if (!staff(who) || !aal2(who)) return ok(null);
      const day = dayStart();
      const open = st.tasks.filter((t) => t.status === "open" && t.assignee_id === who.id);
      const mine = st.leads.filter((l) => !l.duplicate_of && l.owner_id === who.id);
      const times = mine.filter((l) => Date.parse(l.created_at) >= day).flatMap((l) => {
        const out = firstOutbound(st, l.id);
        return out ? [(Date.parse(out) - Date.parse(l.created_at)) / 60_000] : [];
      });
      return ok({
        overdue: open.filter((t) => Date.parse(t.due_at) < Date.now()).length,
        due_today: open.filter((t) => Date.parse(t.due_at) >= day && Date.parse(t.due_at) < day + D).length,
        new_waiting: mine.filter((l) => !firstOutbound(st, l.id)).length,
        first_response_minutes: median(times),
      });
    }
    case "team_strip": {
      if (!staff(who) || !aal2(who) || !has(who, "TL")) return ok(null);
      const people = [["00000000-0000-4000-8000-0000000000a3", "Ravi Counsellor"], ["00000000-0000-4000-8000-0000000000a4", "Meera Counsellor"]] as const;
      return ok(people.map(([id, n]) => ({ staff_id: id, name: n, overdue: st.tasks.filter((t) => t.status === "open" && t.assignee_id === id && Date.parse(t.due_at) < Date.now()).length, first_response_minutes: null })));
    }
    case "dismiss_suggestion": {
      if (!RULES.includes(String(a.p_rule))) return ok({ dismissed: false, code: "bad_rule" });
      if (!REASONS.includes(String(a.p_reason))) return ok({ dismissed: false, code: "bad_reason" });
      if (!staff(who) || !aal2(who)) return ok({ dismissed: false, code: "mfa_required" });
      const l = canSee(st, who, String(a.p_lead_id));
      if (!l) return ok({ dismissed: false, code: "no_access" });
      const version = active(st).version;
      my.dismissals.push({ lead_id: l.id, staff_id: who.id, rule: String(a.p_rule), version, reason: String(a.p_reason), at: new Date().toISOString() });
      audit(st, "insert", "nba_dismissals", l.id, { rule: a.p_rule, reason: a.p_reason });
      return ok({ dismissed: true, version });
    }
    case "nba_rules": {
      if (!staff(who)) return ok(null);
      return ok({ active: active(st), versions: [...my.nba].reverse().map((v) => ({ ...v, published_by: v.published_by })) });
    }
    case "publish_nba_rules": {
      if (!has(who, "ADM") || !aal2(who)) return ok({ published: false, code: "not_permitted" });
      const rules = (a.p_rules ?? []) as { code: string; enabled: boolean }[];
      const params = (a.p_params ?? {}) as Record<string, number>;
      const valid = rules.length === 6 && new Set(rules.map((r) => r.code)).size === 6 && rules.every((r) => RULES.includes(r.code) && typeof r.enabled === "boolean") && PARAMS.every((k) => Number.isInteger(params[k]) && (params[k] as number) >= 1 && (params[k] as number) <= (k === "call_after_hours" ? 72 : 30));
      if (!valid) return ok({ published: false, code: "invalid" });
      const version = (my.nba.at(-1)?.version ?? 0) + 1;
      my.nba.push({ version, rules, params, note: (a.p_note as string | null) ?? null, published_at: new Date().toISOString(), published_by: nameOf(who.id) ?? "Someone" });
      audit(st, "insert", "nba_rule_sets", null, { version });
      return ok({ published: true, version });
    }
    case "nba_dismissal_counts": {
      if (!has(who, "ADM") || !aal2(who)) return ok(null);
      const out = new Map<string, { rule: string; reason: string; version: number; n: number }>();
      for (const d of my.dismissals) {
        const key = `${d.rule}|${d.reason}|${d.version}`;
        const row = out.get(key) ?? { rule: d.rule, reason: d.reason, version: d.version, n: 0 };
        row.n++;
        out.set(key, row);
      }
      return ok([...out.values()]);
    }
    case "save_push_subscription": {
      if (!staff(who) || !aal2(who)) return ok({ saved: false, code: "not_permitted" });
      const endpoint = String(a.p_endpoint ?? "");
      if (!/^https:\/\/\S+$/.test(endpoint)) return ok({ saved: false, code: "invalid" });
      my.pushes = [...my.pushes.filter((p) => p.endpoint !== endpoint), { endpoint, staff_id: who.id, p256dh: String(a.p_p256dh), auth: String(a.p_auth), lang: String(a.p_lang ?? "en") }];
      const devices = my.pushes.filter((p) => p.staff_id === who.id);
      if (devices.length > 10) my.pushes = my.pushes.filter((p) => p !== devices[0]);
      audit(st, "insert", "push_subscriptions", null);
      return ok({ saved: true });
    }
    case "check_push_subscription": {
      if (!staff(who) || !aal2(who)) return ok({ mine: null, code: "not_permitted" });
      if (my.pushes.some((p) => p.endpoint === a.p_endpoint && p.staff_id === who.id)) return ok({ mine: true });
      // Somebody else's, or nobody's: whatever is held for this device goes.
      my.pushes = my.pushes.filter((p) => p.endpoint !== a.p_endpoint);
      return ok({ mine: false });
    }
    case "delete_push_subscription": {
      if (!staff(who) || !aal2(who)) return ok({ deleted: false, code: "not_permitted" });
      const before = my.pushes.length;
      my.pushes = my.pushes.filter((p) => !(p.endpoint === a.p_endpoint && p.staff_id === who.id));
      if (my.pushes.length < before) audit(st, "delete", "push_subscriptions", null);
      return ok({ deleted: my.pushes.length < before });
    }

    // ---- imports --------------------------------------------------------------------------------------------------------
    case "import_start": {
      const code = importGate(who);
      if (code) return ok({ started: false, code });
      const source = String(a.p_source ?? "").trim();
      if (!source || source.length > 80 || !["none", "column", "signed"].includes(String(a.p_consent_basis))) return ok({ started: false, code: "invalid" });
      const id = String(a.p_id);
      my.imports.push({ id, source, consent_basis: String(a.p_consent_basis), status: "uploaded", rows: 0, to_create: 0, created: 0, dropped_dob: 0, duplicates: 0, errors: 0, without_consent: 0, created_at: new Date().toISOString(), finished_at: null, by: nameOf(who.id) ?? "Someone", error_rows: [] });
      audit(st, "insert", "import_runs", id);
      return ok({ started: true, id });
    }
    case "import_checked": {
      const code = importGate(who);
      if (code) return ok({ checked: false, code });
      const r = my.imports.find((x) => x.id === a.p_id);
      const counts = (a.p_counts ?? {}) as Record<string, number>;
      const errors = (a.p_errors ?? []) as { row: number; reason: string }[];
      if (!r || !errors.every((e) => Number.isInteger(e.row) && IMPORT_REASONS.includes(e.reason) && Object.keys(e).length === 2)) return ok({ checked: false, code: "invalid" });
      if (r.status !== "uploaded") return ok({ checked: false, code: "not_ready" });
      Object.assign(r, { status: "checked", rows: counts.rows, to_create: counts.to_create, dropped_dob: counts.dropped_dob, duplicates: counts.duplicates, errors: counts.errors, without_consent: counts.without_consent, error_rows: errors });
      audit(st, "update", "import_runs", r.id, { status: "checked" });
      return ok({ checked: true });
    }
    case "import_begin": {
      const code = importGate(who);
      if (code) return ok({ begun: false, code });
      const r = my.imports.find((x) => x.id === a.p_id);
      if (!r || r.status !== "checked") return ok({ begun: false, code: "not_ready" });
      r.status = "importing";
      audit(st, "update", "import_runs", r.id, { status: "importing" });
      return ok({ begun: true });
    }
    case "import_finish": {
      const code = importGate(who);
      if (code) return ok({ finished: false, code });
      const r = my.imports.find((x) => x.id === a.p_id);
      if (!r || r.status !== "importing") return ok({ finished: false, code: "not_ready" });
      const errors = (a.p_errors ?? []) as { row: number; reason: string }[];
      r.status = "done";
      r.created = Number(a.p_created);
      r.dropped_dob += Number(a.p_dropped);
      r.without_consent = Number(a.p_without_consent);
      r.error_rows = [...r.error_rows, ...errors].sort((x, y) => x.row - y.row);
      // Only a row that failed to be created is an error; a row left out at the check is not (same as api.import_finish).
      r.errors += errors.filter((e) => e.reason === "create_failed").length;
      r.finished_at = new Date().toISOString();
      audit(st, "update", "import_runs", r.id, { status: "done" });
      return ok({ finished: true });
    }
    case "import_fail":
    case "import_cancel": {
      const code = importGate(who);
      const key = name === "import_fail" ? "failed" : "cancelled";
      if (code) return ok({ [key]: false, code });
      const r = my.imports.find((x) => x.id === a.p_id);
      const from = name === "import_fail" ? ["uploaded", "checked", "importing"] : ["uploaded", "checked"];
      if (!r || !from.includes(r.status)) return ok({ [key]: false });
      r.status = key;
      r.finished_at = new Date().toISOString();
      audit(st, "update", "import_runs", r.id, { status: key });
      return ok({ [key]: true });
    }
    case "existing_contacts": {
      if (!has(who, "DIR", "ADM", "MKM", "MKE") || !aal2(who)) return ok(null);
      const phones = new Set((a.p_phone_indexes ?? []) as string[]);
      return ok({ phone: [...new Set(st.leads.filter((l) => !l.duplicate_of && phones.has(l.phone_bidx)).map((l) => l.phone_bidx))], email: [] });
    }
    case "list_imports": {
      if (!has(who, "DIR", "ADM", "MKM", "MKE") || !aal2(who)) return ok(null);
      return ok([...my.imports].reverse().map((r) => ({ ...r, error_rows: undefined })));
    }
    case "get_import": {
      if (!has(who, "DIR", "ADM", "MKM", "MKE") || !aal2(who)) return ok(null);
      return ok(my.imports.find((x) => x.id === a.p_id) ?? null);
    }
    default:
      return undefined;
  }
}

// A morning for the counsellor who signs in: two overdue follow-ups, one due later today, two leads with no contact for days and one
// lead who is not yet due for anything. Times are relative to now, so the run is the same at any hour.
export function seedMyDay(st: LeadsState): void {
  const ravi = "00000000-0000-4000-8000-0000000000a3";
  const day = dayStart();
  const now = Date.now();
  const lead = (n: number) => st.leads.find((l) => l.id.endsWith(String(n).padStart(4, "0")));
  for (const n of [3, 5, 6, 7]) {
    const l = lead(n);
    if (l) Object.assign(l, { owner_id: ravi, team_id: TEAM });
  }
  const task = (n: number, due: number) => st.tasks.push({ id: `55555555-5555-4555-8555-${String(st.tasks.length + 1).padStart(12, "0")}`, lead_id: (lead(n) as { id: string }).id, due_at: new Date(due).toISOString(), status: "open", assignee_id: ravi, note_enc: null, completed_at: null });
  task(1, now - 3 * 3600_000); // Asha Rao: overdue by 3 hours
  task(2, now - 30 * 3600_000); // Vikram Shah: overdue by 30 hours, so ahead of Asha
  task(5, Math.floor((now + day + D) / 2)); // Imran Khan: later today, whenever now is
}

// Two more leads for the drafts and fees group, and one follow-up made by the reminder job: Karan's application was left five days ago,
// Divya's admission fee is due tomorrow, and Imran's follow-up is the job's.
export function seedMyDayDrafts(st: LeadsState): void {
  const ravi = "00000000-0000-4000-8000-0000000000a3";
  const named = (first: string) => st.leads.find((l) => l.first_name === first) as { id: string; owner_id: string | null; team_id: string | null };
  const karan = named("Karan");
  Object.assign(karan, { owner_id: ravi, team_id: TEAM });
  st.myday.facts[karan.id] = { draft_since: new Date(Date.now() - 5 * D).toISOString() };
  st.myday.facts[named("Divya").id] = { fee_due_at: new Date(dayStart() + D + 3600_000 * 17).toISOString() };
  const imran = st.tasks.find((t) => t.lead_id === named("Imran").id);
  if (imran) imran.kind = "application_draft";
}
