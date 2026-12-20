// The Breach Register, Audit Log and onboarding functions of PostgREST (api.*) for the end-to-end run, in memory (R1-M13). They mirror the contracts that
// supabase/tests/database/{breach_register,breach_notice,audit_page,onboarding_gate}.test.sql prove against the real tables: five clocks from the moment a breach was
// noticed, the five items frozen once anyone is told, a refusal returned (and logged as access_denied) for anyone but the DPO, the audit search by actor, action,
// kind and day. It proves nothing about the real database; the pgTAP files do.
import { randomUUID } from "node:crypto";
import type { Caller } from "./fake-privacy";
import type { LeadsState } from "./fake-leads";

type Items = Record<"what_happened" | "consequences" | "what_we_did" | "what_to_do" | "contact", string>;
type Notif = { id: string; to: string; sent_at: string; via: string; count: number | null; note: string | null };
export type BreachRec = {
  id: string; reference: string; noticed_at: string; is_drill: boolean; status: string; nature: string; data_classes: string[]; affected_count: number; minors_affected: number;
  containment: string | null; notice_items: { en: Items; hi?: Items } | null; closed_at: string | null; notifications: Notif[]; affected: { lead_id: string; notified_at: string | null }[];
};
export type AuditRec = { id: number; at: string; actor_kind: "user" | "agent" | "system"; actor_id: string | null; actor_label: string | null; actor_name: string | null; action: string; table_name: string | null; row_id: string | null; fields: string[]; reason: string | null; detail: Record<string, unknown> };
type Onb = { agreement: { version: string; signed_on: string; college_signatory: string; processor_signatory: string; hours: number; file_key: string } | null; dlt: string | null; waba: string | null; cert: string | null; subs: string | null; finished: string | null };
export type ComplianceState = { breaches: BreachRec[]; audit: AuditRec[]; onb: Onb; ref: number };
export type CEnv = { c: ComplianceState; leads: LeadsState; people: { id: string; name: string; status: string }[]; enquiries: { userId: string; leadId: string }[] };
type Out = { status: number; data: unknown } | undefined;

const ok = (data: unknown): Out => ({ status: 200, data });
const MIN = 60_000;
const nextId = (e: CEnv): number => (e.c.audit.at(-1)?.id ?? 0) + 1;
const log = (e: CEnv, who: Caller, action: string, table: string | null, row: string | null, detail: Record<string, unknown> = {}, fields: string[] = []): void => {
  e.c.audit.push({ id: nextId(e), at: new Date().toISOString(), actor_kind: "user", actor_id: who.id, actor_label: null, actor_name: who.name, action, table_name: table, row_id: row, fields, reason: null, detail });
};

const istDay = (ms: number): number => Math.floor((ms + 330 * MIN) / 86_400_000) * 86_400_000 - 330 * MIN;

/** A log with every kind of row the page filters on, all dated today in India time so the figures of the day are not empty. */
export function freshCompliance(): ComplianceState {
  const now = Date.now();
  const start = istDay(now);
  const at = (n: number): string => new Date(Math.max(start, Math.min(now - 1000, start + n * MIN))).toISOString();
  const row = (id: number, o: Partial<AuditRec> & Pick<AuditRec, "action">): AuditRec => ({ id, at: at(id), actor_kind: "user", actor_id: null, actor_label: null, actor_name: null, table_name: null, row_id: null, fields: [], reason: null, detail: {}, ...o });
  const RAVI = "00000000-0000-4000-8000-0000000000a3";
  const ASHA = "00000000-0000-4000-8000-0000000000a1";
  const ANITA = "00000000-0000-4000-8000-0000000000a8";
  const TARA = "00000000-0000-4000-8000-0000000000b1";
  const VIKRAM = "00000000-0000-4000-8000-0000000000b2";
  const NEHA = "00000000-0000-4000-8000-0000000000b3";
  return {
    ref: 0,
    breaches: [],
    onb: { agreement: null, dlt: null, waba: null, cert: null, subs: null, finished: null },
    audit: [
      row(1, { action: "reveal", actor_id: RAVI, actor_name: "Ravi Counsellor", table_name: "lead_contact", row_id: "00000000-0000-4000-8000-000000000001", fields: ["phone"] }),
      row(2, { action: "reveal", actor_id: RAVI, actor_name: "Ravi Counsellor", table_name: "lead_contact", row_id: "00000000-0000-4000-8000-000000000002", fields: ["phone"] }),
      row(3, { action: "reveal", actor_kind: "agent", actor_id: ASHA, actor_name: "Asha Admin", actor_label: "Intake assistant", table_name: "lead_contact", row_id: "00000000-0000-4000-8000-000000000003", fields: ["phone"] }),
      row(9, { action: "reveal", actor_id: TARA, actor_name: "Tara Menon", table_name: "lead_contact", row_id: "00000000-0000-4000-8000-000000000001", fields: ["phone"] }),
      row(10, { action: "reveal", actor_id: VIKRAM, actor_name: "Vikram Iyer", table_name: "lead_contact", row_id: "00000000-0000-4000-8000-000000000002", fields: ["email"] }),
      row(11, { action: "reveal", actor_id: NEHA, actor_name: "Neha Kulkarni", table_name: "lead_contact", row_id: "00000000-0000-4000-8000-000000000003", fields: ["phone"] }),
      row(4, { action: "privileged_read", actor_id: ANITA, actor_name: "Dr Anita Verma", table_name: "leads", row_id: "00000000-0000-4000-8000-000000000004", detail: { kind: "access_export" }, fields: ["export"] }),
      row(5, { action: "privileged_read", actor_id: ANITA, actor_name: "Dr Anita Verma", detail: { kind: "break_glass" }, reason: "Production database unreachable, restoring from backup." }),
      row(6, { action: "access_denied", actor_id: RAVI, actor_name: "Ravi Counsellor", table_name: "privacy_requests", row_id: "00000000-0000-4000-8000-000000000005", detail: { kind: "privacy_respond", code: "not_permitted" } }),
      row(7, { action: "alert", actor_kind: "system", detail: { kind: "chain_broken" } }),
      row(8, { action: "update", actor_id: ASHA, actor_name: "Asha Admin", table_name: "leads", row_id: "00000000-0000-4000-8000-000000000001", fields: ["stage"] }),
    ],
  };
}

const NEEDS = { dpo: (w: Caller) => w.roles.includes("DPO") && w.aal === "aal2", audit: (w: Caller) => w.roles.some((r) => ["DIR", "ADM", "DPO"].includes(r)) && w.aal === "aal2", setup: (w: Caller) => w.roles.includes("ADM") && w.aal === "aal2" };

function clocks(e: CEnv, b: BreachRec, now: number) {
  const noticed = Date.parse(b.noticed_at);
  const hours = e.c.onb.agreement?.hours ?? 2;
  const spec = [["college", "contract", hours * 60], ["cert_in", "cert_in_6h", 360], ["board_initial", "without_delay", null], ["board_report", "board_72h", 4320], ["principals", "without_delay", null]] as const;
  return spec.map(([to, rule, minutes]) => {
    const sent = b.notifications.filter((n) => n.to === to).sort((x, y) => x.sent_at.localeCompare(y.sent_at))[0]?.sent_at ?? null;
    const due = minutes === null ? null : new Date(noticed + minutes * MIN).toISOString();
    const state = sent ? (due ? (Date.parse(sent) <= Date.parse(due) ? "sent_on_time" : "sent_late") : "sent") : due ? (Date.parse(due) < now ? "overdue" : "open") : "open_no_deadline";
    return { to, rule, due_at: due, sent_at: sent, state, minutes_to_send: sent ? Math.floor((Date.parse(sent) - noticed) / MIN) : null, elapsed_minutes: Math.max(0, Math.floor((now - noticed) / MIN)) };
  });
}
const summary = (e: CEnv, b: BreachRec, now: number) => ({
  id: b.id, reference: b.reference, noticed_at: b.noticed_at, is_drill: b.is_drill, status: b.status, nature: b.nature, data_classes: b.data_classes, affected_count: b.affected_count, minors_affected: b.minors_affected,
  containment: b.containment, has_notice: b.notice_items !== null, closed_at: b.closed_at, clocks: clocks(e, b, now),
});
const live = (e: CEnv, id: string) => e.leads.leads.find((l) => l.id === id && !l.restricted && !l.duplicate_of);
const told = (b: BreachRec): boolean => b.affected.some((a) => a.notified_at) || b.notifications.some((n) => n.to === "principals");

/** The functions a signed-in person calls. Undefined for a name this file does not know. */
export function complianceRpc(e: CEnv, name: string, a: Record<string, unknown>, who: Caller): Out {
  const now = Date.now();
  const dpoOnly = (kind: string, table: string, off: unknown): Out | null => {
    if (NEEDS.dpo(who)) return null;
    log(e, who, "access_denied", table, null, { kind, code: "not_permitted" });
    return ok(off);
  };
  const find = (id: unknown) => e.c.breaches.find((b) => b.id === id);
  switch (name) {
    case "open_breach": {
      const no = dpoOnly("breach_open", "breach_register", { opened: false, code: "not_permitted" });
      if (no) return no;
      const noticed = Date.parse(String(a.p_noticed_at));
      if (Number.isNaN(noticed) || noticed > now + MIN || noticed < now - 366 * 86_400_000) return ok({ opened: false, code: "bad_time" });
      if (!String(a.p_nature ?? "").trim()) return ok({ opened: false, code: "bad_nature" });
      if (!Array.isArray(a.p_data_classes) || a.p_data_classes.length === 0) return ok({ opened: false, code: "bad_classes" });
      if (Number(a.p_minors) > Number(a.p_affected)) return ok({ opened: false, code: "bad_counts" });
      e.c.ref += 1;
      const b: BreachRec = { id: randomUUID(), reference: `BR-${String(new Date().getFullYear()).slice(2)}-${String(e.c.ref).padStart(4, "0")}`, noticed_at: new Date(noticed).toISOString(), is_drill: a.p_drill === true, status: "open", nature: String(a.p_nature).trim(), data_classes: a.p_data_classes as string[], affected_count: Number(a.p_affected), minors_affected: Number(a.p_minors), containment: (a.p_containment as string | null) ?? null, notice_items: null, closed_at: null, notifications: [], affected: [] };
      e.c.breaches.push(b);
      log(e, who, "insert", "breach_register", b.id, { drill: b.is_drill });
      return ok({ opened: true, id: b.id, reference: b.reference });
    }
    case "list_breaches": {
      const no = dpoOnly("breach_list", "breach_register", { granted: false, code: "not_permitted" });
      if (no) return no;
      return ok({ granted: true, breaches: [...e.c.breaches].sort((x, y) => y.noticed_at.localeCompare(x.noticed_at)).map((b) => summary(e, b, now)) });
    }
    case "get_breach": {
      const no = dpoOnly("breach_get", "breach_register", { granted: false, code: "not_permitted" });
      if (no) return no;
      const b = find(a.p_id);
      if (!b) return ok({ granted: false, code: "not_found" });
      const by: Record<string, Record<string, number>> = {};
      const waiting = b.affected.filter((x) => x.notified_at).length;
      if (waiting > 0) by.email = { sent: waiting };
      return ok({
        granted: true,
        breach: { ...summary(e, b, now), notice_items: b.notice_items },
        notifications: [...b.notifications].sort((x, y) => x.sent_at.localeCompare(y.sent_at)),
        affected: { selected: b.affected.length, notified: waiting, waiting: b.affected.length - waiting, minors: 0 },
        sends: { by_channel: by, not_sent: {} },
        agreement: { recorded: e.c.onb.agreement !== null, hours: e.c.onb.agreement?.hours ?? 2, version: e.c.onb.agreement?.version ?? null, signed_on: e.c.onb.agreement?.signed_on ?? null },
        templates: [{ channel: "email", language: "en", registered: true }, { channel: "email", language: "hi", registered: true }, { channel: "sms", language: "en", registered: false }, { channel: "sms", language: "hi", registered: false }],
      });
    }
    case "update_breach": {
      const no = dpoOnly("breach_update", "breach_register", { updated: false, code: "not_permitted" });
      if (no) return no;
      const b = find(a.p_id);
      if (!b) return ok({ updated: false, code: "not_found" });
      if (b.status === "closed") return ok({ updated: false, code: "closed" });
      const f = (a.p_fields ?? {}) as Record<string, unknown>;
      if (typeof f.status === "string" && !["open", "contained", "closed"].includes(f.status)) return ok({ updated: false, code: "bad_status" });
      const affected = typeof f.affected_count === "number" ? f.affected_count : b.affected_count;
      const minors = typeof f.minors_affected === "number" ? f.minors_affected : b.minors_affected;
      if (minors > affected) return ok({ updated: false, code: "bad_counts" });
      Object.assign(b, { affected_count: affected, minors_affected: minors }, typeof f.containment === "string" ? { containment: f.containment } : {}, typeof f.status === "string" ? { status: f.status } : {});
      if (b.status === "closed") b.closed_at = new Date().toISOString();
      log(e, who, "update", "breach_register", b.id, {}, Object.keys(f));
      return ok({ updated: true });
    }
    case "set_breach_notice": {
      const no = dpoOnly("breach_notice", "breach_register", { saved: false, code: "not_permitted" });
      if (no) return no;
      const b = find(a.p_id);
      if (!b) return ok({ saved: false, code: "not_found" });
      if (told(b)) return ok({ saved: false, code: "already_sent" });
      b.notice_items = a.p_items as BreachRec["notice_items"];
      log(e, who, "update", "breach_register", b.id, {}, ["notice_items"]);
      return ok({ saved: true });
    }
    case "record_breach_notification": {
      const no = dpoOnly("breach_record", "breach_notifications", { recorded: false, code: "not_permitted" });
      if (no) return no;
      const b = find(a.p_id);
      if (!b) return ok({ recorded: false, code: "not_found" });
      const sent = Date.parse(String(a.p_sent_at));
      if (Number.isNaN(sent) || sent > now + MIN || sent < Date.parse(b.noticed_at)) return ok({ recorded: false, code: "bad_time" });
      b.notifications.push({ id: randomUUID(), to: String(a.p_recipient), sent_at: new Date(sent).toISOString(), via: String(a.p_via), count: null, note: (a.p_note as string | null) ?? null });
      log(e, who, "insert", "breach_notifications", b.id, { to: a.p_recipient });
      return ok({ recorded: true });
    }
    case "add_breach_affected": {
      const no = dpoOnly("breach_affected", "breach_affected", { added: false, code: "not_permitted" });
      if (no) return no;
      const b = find(a.p_id);
      if (!b) return ok({ added: false, code: "not_found" });
      if (a.p_all === true && b.is_drill) return ok({ added: false, code: "drill_list_only" });
      const ids = a.p_all === true ? e.leads.leads.filter((l) => !l.restricted && !l.duplicate_of).map((l) => l.id) : (a.p_refs as string[]).flatMap((r) => e.leads.leads.filter((l) => l.enquiry_ref === r && !l.restricted && !l.duplicate_of).map((l) => l.id));
      const fresh = ids.filter((id) => !b.affected.some((x) => x.lead_id === id));
      b.affected.push(...fresh.map((lead_id) => ({ lead_id, notified_at: null })));
      log(e, who, "insert", "breach_affected", b.id, { count: fresh.length });
      return ok({ added: true, new: fresh.length, already: ids.length - fresh.length, not_found: 0 });
    }
    case "breach_recipients": {
      const no = dpoOnly("breach_recipients", "breach_affected", { granted: false, code: "not_permitted" });
      if (no) return no;
      const b = find(a.p_id);
      if (!b) return ok({ granted: false, code: "not_found" });
      return ok({ granted: true, recipients: b.affected.filter((x) => !x.notified_at && live(e, x.lead_id)).slice(0, Number(a.p_limit) || 200).map((x) => ({ lead_id: x.lead_id, language: "en" })) });
    }
    case "queue_breach_notices": {
      const no = dpoOnly("breach_queue", "breach_affected", { queued: false, code: "not_permitted" });
      if (no) return no;
      const b = find(a.p_id);
      if (!b || !b.notice_items) return ok({ queued: false, code: b ? "no_notice" : "not_found" });
      const r = { queued: true, told: 0, email: 0, sms: 0, portal_only: 0, no_template: 0, unavailable: 0, not_listed: 0, already: 0 };
      for (const it of a.p_items as { lead_id: string }[]) {
        const row = b.affected.find((x) => x.lead_id === it.lead_id);
        const l = live(e, it.lead_id);
        if (!row || !l) { r.not_listed += 1; continue; }
        if (row.notified_at) { r.already += 1; continue; }
        row.notified_at = new Date().toISOString();
        r.told += 1;
        if (l.email_masked) r.email += 1; else { r.portal_only += 1; r.no_template += 1; }
      }
      if (r.told > 0) b.notifications.push({ id: randomUUID(), to: "principals", sent_at: new Date().toISOString(), via: "bulk", count: r.told, note: null });
      log(e, who, "insert", "message_sends", b.id, { breach: b.reference, told: r.told });
      return ok(r);
    }
    case "breach_pack": {
      const no = dpoOnly("breach_pack", "breach_register", { granted: false, code: "not_permitted" });
      if (no) return no;
      const b = find(a.p_id);
      if (!b) return ok({ granted: false, code: "not_found" });
      log(e, who, "privileged_read", "breach_register", b.id, { kind: "breach_pack" }, ["nature", "data_classes", "affected_count", "minors_affected"]);
      return ok({ granted: true, breach: summary(e, b, now), notifications: b.notifications, generated_at: new Date().toISOString() });
    }

    case "audit_search": {
      if (!NEEDS.audit(who)) {
        log(e, who, "access_denied", "audit_log", null, { kind: "audit_page", code: "not_permitted" });
        return ok({ granted: false, code: "not_permitted" });
      }
      const f = (a.p_filters ?? {}) as Record<string, string>;
      const limit = Math.min(Math.max(Number(a.p_limit) || 50, 1), 200);
      const hit = e.c.audit
        .filter((r) => (a.p_before_id == null || r.id < Number(a.p_before_id)) && (!f.actor_kind || r.actor_kind === f.actor_kind) && (!f.actor_id || r.actor_id === f.actor_id) && (!f.action || r.action === f.action) && (!f.table_name || r.table_name === f.table_name)
          && (!f.subject || r.row_id === f.subject) && (!f.detail_kind || (f.detail_kind === "any_export" ? ["export", "access_export", "breach_pack"].includes(String(r.detail.kind)) : r.detail.kind === f.detail_kind))
          && (!f.from || r.at >= f.from) && (!f.to || r.at < f.to))
        .sort((x, y) => y.id - x.id);
      const rows = hit.slice(0, limit);
      return ok({ granted: true, rows, next_before_id: hit.length > limit ? rows.at(-1)?.id ?? null : null });
    }
    case "audit_kpis": {
      if (!NEEDS.audit(who)) {
        log(e, who, "access_denied", "audit_log", null, { kind: "audit_page", code: "not_permitted" });
        return ok({ granted: false, code: "not_permitted" });
      }
      const day = istDay(now);
      const week = day - ((new Date(day + 330 * MIN).getUTCDay() + 6) % 7) * 86_400_000;
      const within = (r: AuditRec, from: number) => Date.parse(r.at) >= from;
      const isExport = (r: AuditRec) => r.action === "privileged_read" && ["export", "access_export", "breach_pack"].includes(String(r.detail.kind));
      const reveals = e.c.audit.filter((r) => r.action === "reveal" && within(r, day));
      const by = new Map<string | null, { name: string | null; label: string | null; count: number }>();
      for (const r of reveals) by.set(r.actor_id, { name: r.actor_name, label: r.actor_label, count: (by.get(r.actor_id)?.count ?? 0) + 1 });
      return ok({
        granted: true, reveals_today_total: reveals.length,
        reveals_today_top: [...by.entries()].sort((x, y) => y[1].count - x[1].count).slice(0, 5).map(([actor_id, v]) => ({ actor_id, ...v })),
        exports_week: e.c.audit.filter((r) => isExport(r) && within(r, week)).length,
        refused_today: e.c.audit.filter((r) => r.action === "access_denied" && within(r, day)).length,
        refused_week: e.c.audit.filter((r) => r.action === "access_denied" && within(r, week)).length,
        privileged_reads_week: e.c.audit.filter((r) => r.action === "privileged_read" && within(r, week)).length,
        break_glass_week: e.c.audit.filter((r) => r.action === "privileged_read" && r.detail.kind === "break_glass" && within(r, week)).length,
      });
    }

    case "onboarding_status": {
      if (!NEEDS.setup(who)) return ok({ granted: false, code: "not_permitted" });
      const o = e.c.onb;
      const items = [
        { id: "agreement", done: o.agreement !== null, version: o.agreement?.version ?? null, signed_on: o.agreement?.signed_on ?? null, breach_notice_hours: o.agreement?.hours ?? null, file_key: o.agreement?.file_key ?? null },
        { id: "dlt", done: o.dlt !== null, reference: o.dlt },
        { id: "waba_inr", done: o.waba !== null, at: o.waba },
        { id: "cert_in_contact", done: o.cert !== null, staff_id: o.cert, name: e.people.find((p) => p.id === o.cert)?.name ?? null },
        { id: "sub_processors", done: o.subs !== null, at: o.subs, count: 6 },
      ];
      return ok({ granted: true, items, ready: items.every((i) => i.done), finished_at: o.finished });
    }
    case "set_onboarding_item": {
      if (!NEEDS.setup(who)) return ok({ saved: false, code: "not_permitted" });
      const v = String(a.p_value ?? "").trim();
      const o = e.c.onb;
      const stamp = new Date().toISOString();
      if (a.p_item === "dlt") o.dlt = v || null;
      else if (a.p_item === "waba_inr") o.waba = v === "yes" ? stamp : null;
      else if (a.p_item === "sub_processors") o.subs = v === "yes" ? stamp : null;
      else if (a.p_item === "cert_in_contact") {
        if (v && !e.people.some((p) => p.id === v && p.status === "active")) return ok({ saved: false, code: "bad_staff" });
        o.cert = v || null;
      } else return ok({ saved: false, code: "bad_value" });
      log(e, who, "update", "settings", null, {}, [String(a.p_item)]);
      return ok({ saved: true });
    }
    case "record_processing_agreement": {
      if (!NEEDS.setup(who)) return ok({ recorded: false, code: "not_permitted" });
      if (e.c.onb.agreement?.version === String(a.p_version).trim()) return ok({ recorded: false, code: "version_exists" });
      if (String(a.p_signed_on) > new Date().toISOString().slice(0, 10)) return ok({ recorded: false, code: "bad_date" });
      e.c.onb.agreement = { version: String(a.p_version).trim(), signed_on: String(a.p_signed_on), college_signatory: String(a.p_college_signatory), processor_signatory: String(a.p_processor_signatory), hours: Number(a.p_breach_notice_hours), file_key: String(a.p_file_key) };
      log(e, who, "insert", "processing_agreements", null, {});
      return ok({ recorded: true, id: randomUUID() });
    }
    case "finish_onboarding": {
      if (!NEEDS.setup(who)) return ok({ finished: false, code: "not_permitted" });
      const o = e.c.onb;
      const missing = [o.agreement ? null : "agreement", o.dlt ? null : "dlt", o.waba ? null : "waba_inr", o.cert ? null : "cert_in_contact", o.subs ? null : "sub_processors"].filter((x): x is string => x !== null);
      if (missing.length > 0) return ok({ finished: false, code: "incomplete", missing });
      o.finished = new Date().toISOString();
      log(e, who, "update", "settings", null, {}, ["onboarding_finished_at"]);
      return ok({ finished: true });
    }
    case "my_breach_notices": {
      // The notices about the profiles this account holder owns, once each, newest first.
      const owned = e.enquiries.filter((x) => x.userId === who.id).map((x) => x.leadId);
      const rows = e.c.breaches.flatMap((b) => {
        const hit = b.affected.find((x) => x.notified_at && owned.includes(x.lead_id));
        return hit && b.notice_items ? [{ breach_id: b.id, reference: b.reference, noticed_at: b.noticed_at, notified_at: hit.notified_at as string, language: "en", items: b.notice_items.en, profile: e.leads.leads.find((l) => l.id === hit.lead_id)?.first_name ?? null, enquiry_ref: null }] : [];
      });
      return ok(rows.sort((x, y) => y.notified_at.localeCompare(x.notified_at)));
    }
    default:
      return undefined;
  }
}
