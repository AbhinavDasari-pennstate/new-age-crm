// The inbox functions of PostgREST (api.*) for the end-to-end run, in memory: threads, the pick, replies, templates, assign, read, the numbers
// on top. It mirrors the contracts that supabase/tests/database/{inbox,conversations_scope,first_response}.test.sql prove against the real
// database (who sees which thread, the pick is shown on each message, the 24 hour window is strict, a template is the only way after it).
// It proves nothing about the real database; the pgTAP files do. Text arrives as ciphertext from the app and goes back out unchanged.
// What it mirrors from the fixes of the review: a stranger's thread (nobody holds the number) is in scope only while its text is on hold, and a
// number whose profiles are all restricted is nobody's; a pick moves only the lines of profiles the caller may send on; a template reply to a
// profile needs the profile's consent; the navigation count is the unread count, capped at 100.
import { randomUUID } from "node:crypto";
import { has, nameOf, type Lead, type LeadsState, type Tpl, type Who } from "./fake-leads";

export type FakeMessage = {
  id: string; direction: "inbound" | "outbound"; kind: string; body_enc: string | null; delivery_status: string | null; failure_code: string | null; template_name: string | null;
  occurred_at: string; actor_id: string | null; lead_id: string | null; picked: boolean;
};
export type FakePending = { id: string; status: "queued" | "sending" | "failed" | "cancelled"; cancel_code: string | null; created_at: string; template_name: string | null; text_enc: string | null; queued_by: string; lead_id: string | null; vars_enc: string | null };
export type FakeConversation = {
  id: string; channel: "whatsapp" | "sms"; phone_bidx: string; phone_masked: string; last_inbound_at: string; unread_count: number; assigned_to: string | null; selected_lead_id: string | null;
  // hold_until is set: a stranger's text kept for the enquiry that may follow.
  hold: boolean;
  messages: FakeMessage[]; pending: FakePending[];
};

const WINDOW_MS = 24 * 3600_000;
const COUNSELLOR = "00000000-0000-4000-8000-0000000000a3"; // Ravi, who signs in
const TL = "00000000-0000-4000-8000-0000000000a5";
const TARA = "00000000-0000-4000-8000-0000000000a6";
const PEOPLE: Record<string, { name: string; roles: string[] }> = {
  [COUNSELLOR]: { name: "Ravi Counsellor", roles: ["CNS"] },
  [TL]: { name: "Tushar Leader", roles: ["TL"] },
  [TARA]: { name: "Tara Teamlead", roles: ["TL"] },
};
const personName = (id: string | null): string | null => (id ? (PEOPLE[id]?.name ?? nameOf(id)) : null);

const ok = (data: unknown) => ({ status: 200, data });
const live = (st: LeadsState, c: FakeConversation): Lead[] => st.leads.filter((l) => !l.duplicate_of && !l.restricted && l.phone_bidx === c.phone_bidx);
const onFile = (st: LeadsState, c: FakeConversation): boolean => st.leads.some((l) => !l.duplicate_of && l.phone_bidx === c.phone_bidx);
const mine = (st: LeadsState, who: Who, c: FakeConversation): Lead[] => live(st, c).filter((l) => has(who, "DIR", "TL") || (has(who, "CNS") && l.owner_id === who.id));
const inScope = (st: LeadsState, who: Who, c: FakeConversation): boolean => mine(st, who, c).length > 0 || (c.hold && !onFile(st, c) && has(who, "DIR", "TL", "CNS", "TC"));
// Can staff answer it: a profile holds the number and the text is not on hold (app.reply_target's test).
const answerable = (st: LeadsState, c: FakeConversation): boolean => !c.hold && live(st, c).length > 0;
const effective = (st: LeadsState, c: FakeConversation): string | null => {
  const l = live(st, c);
  if (c.selected_lead_id && l.some((x) => x.id === c.selected_lead_id)) return c.selected_lead_id;
  return l.length === 1 ? (l[0] as Lead).id : null;
};
const fullName = (l: Lead): string => [l.first_name, l.last_name].filter(Boolean).join(" ");
const registered = (t: Tpl): boolean => (t.channel === "sms" ? Boolean(t.dlt_template_id && t.dlt_header && t.dlt_category) : t.channel === "whatsapp" ? t.wa_approval_status === "approved" && Boolean(t.wa_template_name) : true);
const hex = (b: unknown): string | null => (typeof b === "string" && b.startsWith("\\x") && b.length > 2 ? b : null);

// app.reply_block_reason: free text only on WhatsApp and strictly inside 24 hours; a template on its own channel, never marketing, only a registered one.
function blockReason(st: LeadsState, c: FakeConversation, template: Tpl | null | undefined, nowMs: number): string | null {
  if (template !== undefined) {
    if (!template || !template.active) return "template_unavailable";
    if (template.category === "marketing") return "marketing_to_conversation";
    if (template.channel !== c.channel) return "channel_mismatch";
    if (!registered(template)) return "template_unregistered";
    return null;
  }
  if (c.channel !== "whatsapp") return "text_not_allowed";
  return nowMs < Date.parse(c.last_inbound_at) + WINDOW_MS ? null : "window_closed";
}

// api.reply_target: who a reply is about, or why it cannot go.
function target(st: LeadsState, who: Who, c: FakeConversation | undefined): { code: string | null; lead: string | null } {
  if (!c || !inScope(st, who, c)) return { code: "no_access", lead: null };
  if (!answerable(st, c)) return { code: "no_profile", lead: null };
  const e = effective(st, c);
  if (!e) return { code: "pick_profile", lead: null };
  if (!mine(st, who, c).some((l) => l.id === e)) return { code: "profile_not_yours", lead: null };
  return { code: null, lead: e };
}

const lastWord = (c: FakeConversation): boolean => {
  const inbound = c.messages.filter((m) => m.direction === "inbound").map((m) => Date.parse(m.occurred_at));
  const outbound = c.messages.filter((m) => m.direction === "outbound" && m.delivery_status !== "failed").map((m) => Date.parse(m.occurred_at));
  return inbound.length > 0 && Math.max(...inbound) > (outbound.length ? Math.max(...outbound) : -Infinity);
};

// The median, in minutes, of the first reply to each run of the person's messages (app.inbox_summary_impl, which counts only today's: a spec seeds recent messages, so the fake does not look at the date).
function firstReplies(cs: FakeConversation[]): number[] {
  const out: number[] = [];
  for (const c of cs) {
    const msgs = [...c.messages].sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
    let asked: number | null = null;
    for (const m of msgs) {
      const t = Date.parse(m.occurred_at);
      if (m.direction === "inbound") asked ??= t;
      else if (m.direction === "outbound" && m.delivery_status !== "failed" && asked !== null) {
        out.push(Math.round((t - asked) / 60_000));
        asked = null;
      }
    }
  }
  return out.sort((a, b) => a - b);
}
const median = (xs: number[]): number | null => (xs.length === 0 ? null : Math.round(xs.length % 2 ? (xs[(xs.length - 1) / 2] as number) : ((xs[xs.length / 2 - 1] as number) + (xs[xs.length / 2] as number)) / 2));

export function inboxRpc(st: LeadsState, name: string, a: Record<string, unknown>, who: Who, nowMs: number): { status: number; data: unknown } | undefined {
  const aal2 = who.aal === "aal2";
  const conv = (id: unknown): FakeConversation | undefined => st.inbox.conversations.find((c) => c.id === id);
  const iso = new Date(nowMs).toISOString();
  const staff = has(who, "DIR", "ADM", "TL", "CNS", "TC", "DPO", "LDR");
  const sender = has(who, "DIR", "TL", "CNS", "TC");
  switch (name) {
    case "list_conversations": {
      if (!staff || !aal2 || !sender) return ok([]);
      const filter = String(a.p_filter ?? "all");
      const rows = st.inbox.conversations
        .filter((c) => inScope(st, who, c))
        .filter((c) => (filter === "unread" ? c.unread_count > 0 : filter === "mine" ? c.assigned_to === who.id : true))
        .map((c) => {
          const lives = live(st, c);
          const eff = effective(st, c);
          const effLead = eff ? mine(st, who, c).find((l) => l.id === eff) : undefined;
          const closes = c.channel === "whatsapp" ? Date.parse(c.last_inbound_at) + WINDOW_MS : null;
          const last = [...c.messages].sort((x, y) => y.occurred_at.localeCompare(x.occurred_at))[0];
          return {
            id: c.id, channel: c.channel, phone_masked: c.phone_masked, unknown: lives.length === 0, candidates: lives.length, selected_lead_id: eff, selected_name: effLead ? fullName(effLead) : null, selected_ref: effLead?.enquiry_ref ?? null,
            assigned_to: c.assigned_to, assigned_name: personName(c.assigned_to), unread_count: c.unread_count, last_inbound_at: c.last_inbound_at, window_closes_at: closes === null ? null : new Date(closes).toISOString(),
            window_open: closes !== null && nowMs < closes, awaiting_reply: lastWord(c), answerable: answerable(st, c), last_at: last?.occurred_at ?? c.last_inbound_at, last_direction: last?.direction ?? null, last_body_enc: last?.body_enc ?? null, server_now: iso,
          };
        })
        .filter((r) => (filter === "unknown" ? r.unknown : filter === "closing" ? r.answerable && r.window_open && Date.parse(r.window_closes_at as string) - nowMs < 2 * 3600_000 && r.awaiting_reply : true))
        .sort((x, y) => y.last_at.localeCompare(x.last_at));
      return ok(rows);
    }
    case "inbox_summary": {
      if (!staff || !aal2 || !sender) return ok(null);
      const cs = st.inbox.conversations.filter((c) => inScope(st, who, c));
      const closing = cs.filter((c) => answerable(st, c) && c.channel === "whatsapp" && nowMs < Date.parse(c.last_inbound_at) + WINDOW_MS && Date.parse(c.last_inbound_at) + WINDOW_MS - nowMs < 2 * 3600_000 && lastWord(c)).length;
      const replies = firstReplies(cs);
      return ok({ now: iso, unread: cs.filter((c) => c.unread_count > 0).length, closing, first_reply_minutes: median(replies), replied_today: replies.length });
    }
    case "inbox_unread_count": {
      if (!staff || !aal2 || !sender) return ok(null);
      return ok(Math.min(100, st.inbox.conversations.filter((c) => c.unread_count > 0 && inScope(st, who, c)).length));
    }
    case "conversation_thread": {
      const c = conv(a.p_conversation_id);
      if (!c || !staff || !aal2 || !inScope(st, who, c)) return ok(null);
      const lives = live(st, c);
      const mineLeads = mine(st, who, c);
      const eff = effective(st, c);
      const t = target(st, who, c);
      const closes = c.channel === "whatsapp" ? Date.parse(c.last_inbound_at) + WINDOW_MS : null;
      const free = !answerable(st, c) ? "no_profile" : eff === null ? "pick_profile" : t.code === "profile_not_yours" ? "profile_not_yours" : blockReason(st, c, undefined, nowMs);
      const tpl = !answerable(st, c) ? "no_profile" : eff === null ? "pick_profile" : t.code === "profile_not_yours" ? "profile_not_yours" : null;
      const lead = (id: string | null): Lead | undefined => (id ? mineLeads.find((l) => l.id === id) : undefined);
      return ok({
        now: iso,
        conversation: {
          id: c.id, channel: c.channel, phone_masked: c.phone_masked, unknown: lives.length === 0, assigned_to: c.assigned_to, assigned_name: personName(c.assigned_to), selected_lead_id: c.selected_lead_id,
          effective_lead_id: eff && lead(eff) ? eff : null, needs_pick: eff === null && lives.length > 1, other_profiles: lives.length - mineLeads.length, unread_count: c.unread_count, last_inbound_at: c.last_inbound_at,
          window_closes_at: closes === null ? null : new Date(closes).toISOString(), window_open: closes !== null && nowMs < closes, free_text_block: free, template_block: tpl, awaiting_reply: lastWord(c),
        },
        candidates: mineLeads.map((l) => ({ id: l.id, name: fullName(l), enquiry_ref: l.enquiry_ref, stage: l.stage, selected: l.id === eff })).sort((x, y) => x.name.localeCompare(y.name)),
        messages: [...c.messages].sort((x, y) => x.occurred_at.localeCompare(y.occurred_at)).map((m) => ({
          id: m.id, direction: m.direction, kind: m.kind, body_enc: m.body_enc, delivery_status: m.delivery_status, failure_code: m.failure_code, template_name: m.template_name, occurred_at: m.occurred_at,
          actor_name: m.actor_id ? personName(m.actor_id) : null, lead_id: lead(m.lead_id) ? m.lead_id : null, lead_name: lead(m.lead_id) ? fullName(lead(m.lead_id) as Lead) : null, lead_ref: lead(m.lead_id)?.enquiry_ref ?? null,
          lead_hidden: m.lead_id !== null && !lead(m.lead_id), picked: m.picked,
        })),
        pending: c.pending.filter((p) => p.status !== undefined).map((p) => ({ id: p.id, status: p.status, cancel_code: p.cancel_code, created_at: p.created_at, template_name: p.template_name, text_enc: p.text_enc, queued_by_name: personName(p.queued_by) })),
      });
    }
    case "conversation_assignees": {
      const c = conv(a.p_conversation_id);
      if (!c || !aal2 || !inScope(st, who, c)) return ok([]);
      const owners = new Set(live(st, c).map((l) => l.owner_id));
      return ok(Object.entries(PEOPLE).filter(([id, p]) => p.roles.includes("TL") || owners.has(id)).map(([id, p]) => ({ id, name: p.name })).sort((x, y) => x.name.localeCompare(y.name)));
    }
    case "mark_conversation_read": {
      const c = conv(a.p_conversation_id);
      if (!aal2) return ok({ read: false, code: "mfa_required" });
      if (!c || !inScope(st, who, c)) return ok({ read: false, code: "no_access" });
      c.unread_count = 0;
      return ok({ read: true });
    }
    case "pick_conversation_profile": {
      const c = conv(a.p_conversation_id);
      if (!aal2) return ok({ picked: false, code: "mfa_required" });
      if (!c || !inScope(st, who, c)) return ok({ picked: false, code: "no_access" });
      const lead = String(a.p_lead_id);
      if (!live(st, c).some((l) => l.id === lead)) return ok({ picked: false, code: "bad_profile" });
      if (!mine(st, who, c).some((l) => l.id === lead)) return ok({ picked: false, code: "no_access" });
      c.selected_lead_id = lead;
      const move = a.p_move_earlier === true;
      // Lines and waiting replies on a profile the caller may not send on stay where they are: nobody takes another person's lines.
      const yours = new Set(mine(st, who, c).map((l) => l.id));
      for (const m of c.messages) if (m.lead_id === null || (move && m.picked && yours.has(m.lead_id))) { m.lead_id = lead; m.picked = true; }
      if (move) for (const p of c.pending) if (p.status === "queued" && (p.lead_id === null || yours.has(p.lead_id))) p.lead_id = lead;
      return ok({ picked: true, lead_id: lead });
    }
    case "assign_conversation": {
      const c = conv(a.p_conversation_id);
      if (!aal2) return ok({ assigned: false, code: "mfa_required" });
      if (!c || !inScope(st, who, c)) return ok({ assigned: false, code: "no_access" });
      const to = (a.p_staff_id as string | null) ?? null;
      if (to !== null) {
        const owners = new Set(live(st, c).map((l) => l.owner_id));
        const p = PEOPLE[to];
        if (!p || !(p.roles.includes("TL") || owners.has(to))) return ok({ assigned: false, code: "bad_assignee" });
      }
      c.assigned_to = to;
      return ok({ assigned: true });
    }
    case "queue_reply": {
      const c = conv(a.p_conversation_id);
      if (!aal2) return ok({ queued: false, code: "mfa_required" });
      const t = target(st, who, c);
      if (t.code || !c) return ok({ queued: false, code: t.code });
      const text = hex(a.p_text_enc);
      if (!text) return ok({ queued: false, code: "empty" });
      const why = blockReason(st, c, undefined, nowMs);
      if (why) return ok({ queued: false, code: why });
      c.pending.push({ id: randomUUID(), status: "queued", cancel_code: null, created_at: iso, template_name: null, text_enc: text, queued_by: who.id, lead_id: t.lead, vars_enc: null });
      return ok({ queued: true, id: c.pending[c.pending.length - 1]?.id });
    }
    case "queue_reply_template": {
      const c = conv(a.p_conversation_id);
      if (!aal2) return ok({ queued: false, code: "mfa_required" });
      const t = target(st, who, c);
      if (t.code || !c) return ok({ queued: false, code: t.code });
      const tpl = st.templates.find((x) => x.id === a.p_template_id);
      const why = blockReason(st, c, tpl ?? null, nowMs);
      if (why) return ok({ queued: false, code: why });
      // A template to a profile is a message to that person: their agreement for this channel, as every send needs it.
      if (!st.leads.find((l) => l.id === t.lead)?.optIn.includes((tpl as Tpl).channel)) return ok({ queued: false, code: "no_opt_in" });
      if (a.p_var_count !== (tpl as Tpl).variable_count || ((tpl as Tpl).variable_count > 0 && !hex(a.p_vars_enc))) return ok({ queued: false, code: "bad_variables" });
      c.pending.push({ id: randomUUID(), status: "queued", cancel_code: null, created_at: iso, template_name: (tpl as Tpl).name, text_enc: null, queued_by: who.id, lead_id: t.lead, vars_enc: hex(a.p_vars_enc) });
      return ok({ queued: true, id: c.pending[c.pending.length - 1]?.id });
    }
    default:
      return undefined;
  }
}

// What the worker does for a spec: one waiting reply goes (the line lands on the profile it named, by the person who queued it), or a message
// from the person arrives (it follows the pick when two profiles share the number, else stays with the conversation).
export function deliverPending(st: LeadsState, text: (p: FakePending) => string | null, nowMs: number): number {
  let n = 0;
  for (const c of st.inbox.conversations) {
    for (const p of c.pending.filter((x) => x.status === "queued")) {
      p.status = "sending";
      c.messages.push({
        id: randomUUID(), direction: "outbound", kind: c.channel, body_enc: text(p), delivery_status: "sent", failure_code: null, template_name: p.template_name, occurred_at: new Date(nowMs).toISOString(),
        actor_id: p.queued_by, lead_id: p.lead_id, picked: p.lead_id !== null && live(st, c).length > 1,
      });
      c.pending = c.pending.filter((x) => x !== p);
      n += 1;
    }
  }
  return n;
}

export function arrive(st: LeadsState, id: string, bodyEnc: string, nowMs: number): boolean {
  const c = st.inbox.conversations.find((x) => x.id === id);
  if (!c) return false;
  const lives = live(st, c);
  const lead = lives.length === 1 ? (lives[0] as Lead).id : lives.some((l) => l.id === c.selected_lead_id) ? c.selected_lead_id : null;
  c.messages.push({ id: randomUUID(), direction: "inbound", kind: c.channel, body_enc: bodyEnc, delivery_status: null, failure_code: null, template_name: null, occurred_at: new Date(nowMs).toISOString(), actor_id: null, lead_id: lead, picked: lead !== null && lives.length !== 1 });
  c.last_inbound_at = new Date(nowMs).toISOString();
  c.unread_count += 1;
  return true;
}
