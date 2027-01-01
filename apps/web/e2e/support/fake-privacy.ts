// The privacy functions of PostgREST (api.*) for the end-to-end run, in memory (R1-M12). They mirror the contracts that
// supabase/tests/database/{erasure_two_person,erasure_restricted,privacy_requests,purge,withdraw_link,retention_floor}.test.sql prove
// against the real tables: erasure takes two different people and restricts the profile at once, a restricted profile is in no list, a
// wrong identification is refused and logged as access_denied, a retention period under a year is refused, a withdrawal by link writes
// the consent ledger. It proves nothing about the real database; the pgTAP files do. Words a person or the DPO writes arrive as
// ciphertext and go back out unchanged, as they do in the real tables.
import { randomUUID } from "node:crypto";
import type { Audit, LeadsState } from "./fake-leads";

export type Req = {
  id: string; kind: string; lead_id: string; enquiry_ref: string; status: "open" | "awaiting_second" | "approved" | "completed" | "rejected"; raised_by: "portal" | "dpo";
  verification_method: string; requester_id: string | null; received_at: string; due_at: string; outcome: string | null; closed_at: string | null;
  first_approver_id: string | null; first_approver_name: string | null; created_by: string | null; first_approved_at: string | null; details_enc: string | null; response_enc: string | null; actions_taken: string[];
};
export type PrivacyState = { requests: Req[]; retention: { rule_key: string; period_days: number | null }[]; holds: string[] };
export const freshPrivacy = (): PrivacyState => ({ requests: [], retention: ["non_converted_lead", "rejected_application", "admitted_record"].map((rule_key) => ({ rule_key, period_days: null })), holds: [] });

type Enquiry = { userId: string; leadId: string; ref: string; firstName: string; frozenOn?: string };
type Consent = { leadId: string; purpose: string; kind: "given" | "withdrawn"; noticeId: string; channel: string; retiredAt?: string; at?: string };
type Notice = { version: number; language: string; body: { purposes: { purpose: string; label: string }[] } };
export type Env = { p: PrivacyState; leads: LeadsState; enquiries: Enquiry[]; consents: Consent[]; notices: Notice[] };
export type Caller = { id: string; roles: string[]; aal: string; staff: boolean; name: string };
type Out = { status: number; data: unknown } | undefined;

const FLOOR = 365;
const ok = (data: unknown): Out => ({ status: 200, data });
const has = (w: Caller, ...r: string[]): boolean => w.roles.some((x) => r.includes(x));
const aal2 = (w: Caller): boolean => w.aal === "aal2";
const MARKETING = ["marketing_whatsapp", "marketing_email", "marketing_sms"];

const audit = (e: Env, action: string, table: string | null, row_id: string | null, detail: Record<string, unknown> = {}): void => void (e.leads.audit as Audit[]).push({ action, table: table ?? "", row_id, detail });
const lead = (e: Env, id: string) => e.leads.leads.find((l) => l.id === id);
const live = (e: Env, ref: string) => e.leads.leads.find((l) => l.enquiry_ref === ref && !l.restricted && !l.duplicate_of);
// A person is every profile merged into one; here, the profile and the duplicates pointing at it.
const family = (e: Env, id: string): string[] => {
  const root = lead(e, id)?.duplicate_of ?? id;
  return [root, ...e.leads.leads.filter((l) => l.duplicate_of === root).map((l) => l.id)];
};
const latest = (e: Env, leadIds: string[], purpose: string): Consent | undefined => [...e.consents].reverse().find((c) => leadIds.includes(c.leadId) && c.purpose === purpose);

function restrict(e: Env, id: string, by: string): string[] {
  for (const m of family(e, id)) {
    const l = lead(e, m);
    if (!l) continue;
    l.restricted = true;
    // The contact ciphertext goes at once, as the real approval deletes it.
    l.phone_enc = null;
    l.email_enc = null;
    for (const purpose of new Set(e.consents.filter((c) => c.leadId === m).map((c) => c.purpose))) {
      const last = latest(e, [m], purpose);
      if (last?.kind === "given") e.consents.push({ leadId: m, purpose, kind: "withdrawn", noticeId: last.noticeId, channel: "erasure" });
    }
    audit(e, "update", "leads", m, { erasure_state: "restricted", by });
  }
  return ["restricted", "contact_deleted"];
}

const view = (r: Req, legal_hold: boolean | null = null) => ({ legal_hold, id: r.id, kind: r.kind, lead_id: r.lead_id, enquiry_ref: r.enquiry_ref, status: r.status, raised_by: r.raised_by, verification_method: r.verification_method, received_at: r.received_at, due_at: r.due_at, outcome: r.outcome, closed_at: r.closed_at, first_approved_at: r.first_approved_at, details_enc: r.details_enc, response_enc: r.response_enc, actions_taken: r.actions_taken });
const newReq = (e: Env, o: Partial<Req> & Pick<Req, "kind" | "lead_id" | "enquiry_ref" | "raised_by" | "verification_method">): Req => {
  const r: Req = { id: randomUUID(), status: "open", requester_id: null, received_at: new Date().toISOString(), due_at: new Date(Date.now() + 90 * 86_400_000).toISOString(), outcome: null, closed_at: null, first_approver_id: null, first_approver_name: null, created_by: null, first_approved_at: null, details_enc: null, response_enc: null, actions_taken: [], ...o };
  e.p.requests.push(r);
  audit(e, "insert", "privacy_requests", r.id, { kind: r.kind });
  return r;
};

/** The functions the web server calls with the service key (no person's token). `dpoIds` are the staff accounts that hold the DPO role. */
export function privacyService(e: Env, name: string, a: Record<string, unknown>, dpoIds: string[]): Out {
  if (name === "svc_privacy_contact") {
    // Only the DPO may have a code sent to a person's contact: any other staff member is refused, and it is recorded.
    if (!dpoIds.includes(String(a.p_actor))) {
      audit(e, "access_denied", null, null, { kind: "privacy_identify", code: "not_permitted", by: a.p_actor ?? null });
      return ok([{ profile_found: false, lead_id: null, phone_enc: null, email_enc: null, code: "not_permitted" }]);
    }
    const l = live(e, String(a.p_enquiry_ref));
    if (!l) return ok([{ profile_found: false, lead_id: null, phone_enc: null, email_enc: null, code: "unknown" }]);
    audit(e, "privileged_read", "lead_contact", l.id, { kind: "privacy_identify", by: a.p_actor });
    return ok([{ profile_found: true, lead_id: l.id, phone_enc: l.phone_enc, email_enc: l.email_enc ?? null, code: "ok" }]);
  }
  if (name === "svc_privacy_identify") {
    const l = live(e, String(a.p_enquiry_ref));
    if (!dpoIds.includes(String(a.p_actor))) return ok({ identified: false, code: "not_permitted" });
    if (a.p_verified !== true || !l) {
      // A wrong pair is refused and logged without the reference.
      audit(e, "access_denied", null, null, { kind: "privacy_identify", code: "wrong_pair" });
      return ok({ identified: false, code: "wrong_pair" });
    }
    return ok({ identified: true, lead_id: l.id, enquiry_ref: l.enquiry_ref });
  }
  if (name === "svc_create_privacy_request") {
    if (!dpoIds.includes(String(a.p_actor))) return ok({ created: false, code: "not_permitted" });
    const l = lead(e, String(a.p_lead_id));
    if (!l || l.restricted) return ok({ created: false, code: "unknown_profile" });
    const r = newReq(e, { kind: String(a.p_kind), lead_id: l.id, enquiry_ref: l.enquiry_ref, raised_by: "dpo", verification_method: "enquiry_ref_otp", created_by: String(a.p_actor), details_enc: (a.p_details_enc as string | null) ?? null });
    return ok({ created: true, request_id: r.id });
  }
  if (name === "svc_withdraw_by_link") {
    const purpose = String(a.p_purpose);
    if (!MARKETING.includes(purpose)) return ok({ status: "bad_purpose" });
    const enq = e.enquiries.find((x) => x.ref === a.p_enquiry_ref);
    if (!enq) return ok({ status: "unknown" });
    const last = latest(e, family(e, enq.leadId), purpose);
    if (!last || last.kind === "withdrawn") return ok({ status: "not_given" });
    e.consents.push({ leadId: last.leadId, purpose, kind: "withdrawn", noticeId: last.noticeId, channel: "link", at: new Date().toISOString() });
    audit(e, "insert", "consents", last.leadId, { purpose, kind: "withdrawn", channel: "link" });
    return ok({ status: "withdrawn", purpose });
  }
  return undefined;
}

/** The rest: a staff member, or an applicant holding a profile, with their own token. */
export function privacyRpc(e: Env, name: string, a: Record<string, unknown>, who: Caller): Out {
  const { p } = e;
  switch (name) {
    // ---- the person's own page ------------------------------------------------------------------------------------------------
    case "my_privacy_profiles": {
      // A restricted profile is not listed, as in the real function (it reads under the holder's own policies).
      const mine = e.enquiries.filter((x) => x.userId === who.id && !lead(e, x.leadId)?.restricted);
      return ok(mine.map((x) => {
        const l = lead(e, x.leadId);
        const ids = family(e, x.leadId);
        const purposes = [...new Set(e.consents.filter((c) => ids.includes(c.leadId)).map((c) => c.purpose))].sort();
        return {
          lead_id: x.leadId, enquiry_ref: x.ref, first_name: x.firstName, relation: "self", can_withdraw: true, contact_masked: l?.phone_masked ?? null,
          consents: purposes.map((purpose) => {
            const c = latest(e, ids, purpose)!;
            const label = Object.fromEntries(e.notices.filter((n) => n.version === 1).map((n) => [n.language, n.body.purposes.find((q) => q.purpose === purpose)?.label ?? purpose]));
            // A consent the handover at 18 retired is neither given nor withdrawn: it shows as retired, with when and by whom it was given.
            return { purpose, state: c.kind === "given" && c.retiredAt ? "superseded" : c.kind, since: new Date().toISOString(), notice_version: 1, given_by: c.retiredAt ? "parent" : null, superseded_at: c.retiredAt ?? null, label };
          }),
          requests: [],
        };
      }));
    }
    case "create_privacy_request": {
      const enq = e.enquiries.find((x) => x.userId === who.id && x.leadId === a.p_lead_id);
      if (who.staff || !enq) return ok({ created: false, code: "no_access" });
      if (!["correction", "erasure", "grievance", "nomination"].includes(String(a.p_kind))) return ok({ created: false, code: "bad_kind" });
      if (p.requests.some((r) => r.lead_id === enq.leadId && r.requester_id === who.id && r.kind === a.p_kind && (r.status === "open" || r.status === "awaiting_second"))) return ok({ created: false, code: "already_open" });
      const r = newReq(e, { kind: String(a.p_kind), lead_id: enq.leadId, enquiry_ref: enq.ref, raised_by: "portal", verification_method: "portal_session", requester_id: who.id, details_enc: (a.p_details_enc as string | null) ?? null });
      return ok({ created: true, request_id: r.id });
    }
    case "list_privacy_requests": {
      const asDpo = who.staff && has(who, "DPO") && aal2(who);
      const rows = who.staff ? (asDpo ? p.requests : []) : p.requests.filter((r) => r.requester_id === who.id);
      const f = rows.filter((r) => (!a.p_status || r.status === a.p_status) && (!a.p_id || r.id === a.p_id));
      const waiting = (r: Req): boolean => r.status === "open" || r.status === "awaiting_second";
      // The ones still waiting first, the most urgent first, then the closed ones, newest first; only the DPO is told about a legal hold.
      const sorted = [...f].sort((x, y) => Number(waiting(y)) - Number(waiting(x)) || (waiting(x) ? x.due_at.localeCompare(y.due_at) : y.received_at.localeCompare(x.received_at)));
      const limit = typeof a.p_limit === "number" ? Math.min(a.p_limit, 500) : 100;
      return ok(sorted.slice(0, limit).map((r) => view(r, asDpo ? family(e, r.lead_id).some((id) => p.holds.includes(id)) : null)));
    }
    case "privacy_export": {
      const id = String(a.p_lead_id);
      const enq = e.enquiries.find((x) => x.userId === who.id && x.leadId === id);
      const req = p.requests.find((r) => r.id === a.p_request_id);
      const dpo = who.staff && has(who, "DPO") && aal2(who) && req && req.kind === "access" && req.status === "open" && req.lead_id === id;
      if (!enq && !dpo) {
        audit(e, "access_denied", "leads", id, { kind: "privacy_export", code: "no_access" });
        return ok({ granted: false, code: "no_access" });
      }
      const l = lead(e, id);
      const ids = family(e, id);
      audit(e, "privileged_read", "leads", id, { kind: "access_export", by: dpo ? "dpo" : "portal" });
      return ok({
        granted: true, code: "ok",
        data: {
          enquiry_ref: l?.enquiry_ref ?? enq?.ref ?? "",
          profiles: [{ first_name: l?.first_name ?? enq?.firstName ?? null, last_name: l?.last_name ?? null, state: l?.state ?? null, city: l?.city ?? null, phone_masked: l?.phone_masked ?? null, email_masked: l?.email_masked ?? null }],
          consents: e.consents.filter((c) => ids.includes(c.leadId)).map((c) => ({ purpose: c.purpose, kind: c.kind, channel: c.channel })),
          timeline: e.leads.lines.filter((x) => ids.includes(x.lead_id)).map((x) => ({ subject_id: x.lead_id, kind: x.kind, direction: x.direction, outcome: x.outcome, duration_seconds: x.duration_seconds, occurred_at: x.occurred_at, body_enc: null })),
          follow_ups: [],
          requests: p.requests.filter((r) => ids.includes(r.lead_id)).map((r) => ({ kind: r.kind, status: r.status, received_at: r.received_at })),
        },
      });
    }
    default:
  }
  if (!who.staff) return undefined;
  const dpo = has(who, "DPO");
  // A refused call leaves an access_denied row, like the real functions do; a missing second factor is its own reason.
  const refused = (kind: string, table: string, body: Record<string, unknown>): Out => {
    audit(e, "access_denied", table, null, { kind, code: aal2(who) ? "not_permitted" : "mfa_required" });
    return ok({ ...body, code: "not_permitted" });
  };
  switch (name) {
    case "privacy_kpis": {
      if (!dpo || !aal2(who)) return refused("privacy_kpis", "privacy_requests", { granted: false });
      const open = p.requests.filter((r) => r.status === "open" || r.status === "awaiting_second");
      const byPurpose: Record<string, number> = {};
      for (const c of e.consents) if (c.kind === "withdrawn" && c.channel !== "erasure") byPurpose[c.purpose] = (byPurpose[c.purpose] ?? 0) + 1;
      const days = p.requests.filter((r) => r.closed_at).map((r) => (Date.parse(r.closed_at ?? "") - Date.parse(r.received_at)) / 86_400_000).sort((x, y) => x - y);
      return ok({
        granted: true,
        kpis: {
          open_requests: open.length, due_in_14_days: open.filter((r) => Date.parse(r.due_at) < Date.now() + 14 * 86_400_000 && Date.parse(r.due_at) >= Date.now()).length,
          overdue: open.filter((r) => Date.parse(r.due_at) < Date.now()).length, median_days_to_close: days.length ? Math.round((days[Math.floor(days.length / 2)] ?? 0) * 10) / 10 : null,
          withdrawals_by_purpose: byPurpose, erasures_awaiting_second: p.requests.filter((r) => r.kind === "erasure" && r.status === "awaiting_second").length,
          // The messaging queue is real now (nothing is queued in this fake), so the figure is a measured zero. The frozen profiles are this
          // fake's own; it keeps no parent starts, so that figure is a plain zero.
          withdrawals_not_applied: 0, parent_starts_not_completed: 0, profiles_frozen_by_verified_dob: e.enquiries.filter((x) => x.frozenOn).length,
        },
      });
    }
    case "list_retention_policies": return dpo && aal2(who) ? ok({ granted: true, floor_days: FLOOR, policies: p.retention }) : refused("retention", "retention_policies", { granted: false });
    case "set_retention_period": {
      if (!dpo || !aal2(who)) return refused("retention", "retention_policies", { saved: false });
      const days = a.p_period_days as number | null;
      if (days !== null && days < FLOOR) return ok({ saved: false, code: "below_floor", floor_days: FLOOR });
      const rule = p.retention.find((r) => r.rule_key === a.p_rule_key);
      if (!rule) return ok({ saved: false, code: "unknown_rule" });
      rule.period_days = days;
      audit(e, "update", "retention_policies", rule.rule_key, { period_days: days });
      return ok({ saved: true, code: "ok", rule_key: rule.rule_key });
    }
    case "respond_privacy_request": {
      if (!dpo || !aal2(who)) return refused("privacy_respond", "privacy_requests", { responded: false });
      const r = p.requests.find((x) => x.id === a.p_request_id);
      if (!["fulfilled", "not_corrected", "recorded", "resolved", "refused"].includes(String(a.p_outcome))) return ok({ responded: false, code: "bad_outcome" });
      if (!r) return ok({ responded: false, code: "unknown_request" });
      if (r.status !== "open") return ok({ responded: false, code: "not_open" });
      if (r.kind === "erasure" && a.p_outcome !== "refused") return ok({ responded: false, code: "erasure_needs_two" });
      Object.assign(r, { status: a.p_outcome === "refused" ? "rejected" : "completed", outcome: String(a.p_outcome), response_enc: (a.p_response_enc as string | null) ?? null, closed_at: new Date().toISOString() });
      audit(e, "update", "privacy_requests", r.id, { outcome: r.outcome });
      return ok({ responded: true, request_id: r.id, outcome: r.outcome });
    }
    case "apply_correction": {
      if (!dpo || !aal2(who)) return refused("privacy_respond", "privacy_requests", { corrected: false });
      const r = p.requests.find((x) => x.id === a.p_request_id && x.kind === "correction");
      if (!r) return ok({ corrected: false, code: "unknown_request" });
      if (r.status !== "open") return ok({ corrected: false, code: "not_open" });
      const f = (a.p_fields ?? {}) as Record<string, string>;
      const names = Object.keys(f).sort();
      if (names.length === 0 || names.some((k) => !["first_name", "last_name", "state", "city"].includes(k))) return ok({ corrected: false, code: "bad_fields" });
      const l = lead(e, r.lead_id);
      if (!l || l.restricted) return ok({ corrected: false, code: "unknown_profile" });
      Object.assign(l, f);
      Object.assign(r, { status: "completed", outcome: "corrected", response_enc: (a.p_response_enc as string | null) ?? null, closed_at: new Date().toISOString(), actions_taken: [...names, "corrected"] });
      audit(e, "update", "leads", l.id, { corrected: names });
      return ok({ corrected: true, request_id: r.id, fields: names });
    }
    case "submit_erasure": {
      if (!dpo || !aal2(who)) return refused("erasure_submit", "privacy_requests", { submitted: false });
      const r = p.requests.find((x) => x.id === a.p_request_id && x.kind === "erasure");
      if (!r) return ok({ submitted: false, code: "unknown_request" });
      if (r.status !== "open") return ok({ submitted: false, code: "not_open" });
      if (family(e, r.lead_id).some((id) => p.holds.includes(id))) return ok({ submitted: false, code: "legal_hold" });
      Object.assign(r, { status: "awaiting_second", first_approver_id: who.id, first_approver_name: who.name, first_approved_at: new Date().toISOString() });
      audit(e, "update", "privacy_requests", r.id, { status: "awaiting_second" });
      return ok({ submitted: true, request_id: r.id, status: "awaiting_second" });
    }
    case "list_erasure_approvals": {
      if (!has(who, "DIR") || !aal2(who)) return refused("erasure_decide", "privacy_requests", { granted: false });
      return ok({
        granted: true,
        approvals: p.requests.filter((r) => r.kind === "erasure" && r.status === "awaiting_second").sort((x, y) => x.due_at.localeCompare(y.due_at)).map((r) => ({
          request_id: r.id, enquiry_ref: r.enquiry_ref, raised_by: r.raised_by, received_at: r.received_at, due_at: r.due_at, first_approved_at: r.first_approved_at, first_approver_name: r.first_approver_name,
          profiles: family(e, r.lead_id).length, legal_hold: family(e, r.lead_id).some((id) => p.holds.includes(id)),
        })),
      });
    }
    case "decide_erasure": {
      if (!has(who, "DIR") || !aal2(who)) return refused("erasure_decide", "privacy_requests", { decided: false });
      const r = p.requests.find((x) => x.id === a.p_request_id && x.kind === "erasure");
      if (!r || r.status !== "awaiting_second") return ok({ decided: false, code: "not_awaiting" });
      if (r.first_approver_id === who.id || r.created_by === who.id) {
        audit(e, "access_denied", "privacy_requests", r.id, { kind: "erasure_decide", code: "same_person" });
        return ok({ decided: false, code: "same_person" });
      }
      if (a.p_approve !== true) {
        // A refusal by the second person does not close the request: it goes back to the DPO, open.
        Object.assign(r, { status: "open", first_approver_id: null, first_approver_name: null, first_approved_at: null, actions_taken: [...r.actions_taken, "returned_by_director"] });
        audit(e, "update", "privacy_requests", r.id, { status: "open" });
        return ok({ decided: true, request_id: r.id, status: "open" });
      }
      // A hold placed after the request was sent stops the approval too: nothing is restricted, no contact is deleted.
      if (family(e, r.lead_id).some((id) => p.holds.includes(id))) return ok({ decided: false, code: "legal_hold" });
      const done = restrict(e, r.lead_id, who.id);
      Object.assign(r, { status: "approved", actions_taken: [...r.actions_taken, ...done] });
      audit(e, "update", "privacy_requests", r.id, { status: "approved" });
      return ok({ decided: true, request_id: r.id, status: "approved", actions: done });
    }
    case "set_legal_hold": {
      if (!dpo || !aal2(who)) return refused("legal_hold", "leads", { set: false });
      const id = String(a.p_lead_id);
      if (!lead(e, id)) return ok({ set: false, code: "unknown_profile" });
      const on = a.p_hold === true;
      const fam = family(e, id);
      p.holds = on ? [...new Set([...p.holds, ...fam])] : p.holds.filter((x) => !fam.includes(x));
      return ok({ set: true, legal_hold: on });
    }
    default:
      return undefined;
  }
}
