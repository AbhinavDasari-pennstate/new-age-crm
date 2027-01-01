// The campaign functions of PostgREST (api.list_campaigns, api.campaign, api.save_campaign, api.send_campaign, api.test_campaign,
// api.stop_campaign) for the end-to-end run, in memory. They mirror supabase/migrations/20270102110000_campaigns.sql (pgTAP proves the
// real ones): who may, the codes and the order they are checked in. The audience is counted over the fake leads; the seeded states
// carry fixed counts. Nothing here answers with a name, a number or an id of a person.
import { randomUUID } from "node:crypto";
import { aal2, audit, marketing, has, matches, nameOf, ok, type Lead, type LeadsState, type Tpl, type Who } from "./fake-leads";
import { registered } from "./fake-templates";

type Count = { code: string; n: number };
type Counts = { waiting: number; sent: number; delivered: number; failed: number; replied: number; not_sent: Count[]; failed_codes: Count[] };
export type FakeCampaign = {
  id: string; name: string; view_name: string; filters: Record<string, string>; template_id: string; state: "draft" | "sent" | "stopped";
  created_by: string; created_at: string; updated_at: string; scheduled_at: string | null; sent_at: string | null; sent_by: string | null;
  stopped_at: string | null; stopped_by: string | null; text: string; subject: string | null; audience: number | null; left_out: Count[];
  counts: Counts; tests: { lead: string; waiting: number; sent: number; not_sent: Count[] }[];
  // A seeded draft's audience, in place of counting the fake leads. audience null: too many to count.
  fixed?: { in_view: number; left_out: Count[]; audience: number | null };
};

const MANAGER = "00000000-0000-4000-8000-0000000000ad";
const EXECUTIVE = "00000000-0000-4000-8000-0000000000ae";
const QUEUE_LIMIT = 10_000;
const ORDER = ["minor_marketing", "no_opt_in", "no_opt_in_for_number", "withdrawn", "marketing_blocked", "no_contact", "handover_open", "lead_unavailable", "same_contact"];

let campaigns: FakeCampaign[] = [];
let minors = new Set<string>();
let ticks = 0;
export function resetCampaigns(): void {
  campaigns = [];
  minors = new Set();
}
export const campaignState = (): FakeCampaign[] => campaigns;

// updated_at with microseconds, as the database writes it: it is sent back as it came.
const stamp = (now: number): string => new Date(now).toISOString().replace("Z", `${String((ticks += 1) % 1000).padStart(3, "0")}+00:00`);
const SEEDED = "2026-12-01T00:00:00.000000+00:00";
const noCounts = (): Counts => ({ waiting: 0, sent: 0, delivered: 0, failed: 0, replied: 0, not_sent: [], failed_codes: [] });
const templateOf = (st: LeadsState, id: string): Tpl | undefined => st.templates.find((t) => t.id === id);

/** app.campaign_template_code: why a text cannot carry a campaign; null when it can. */
const templateCode = (t: Tpl | undefined): string | null =>
  !t || !t.active ? "template_unavailable" : !registered(t) ? "template_unregistered" : t.category !== "marketing" ? "not_marketing" : t.variable_count !== 0 ? "has_blanks" : null;

const contactOf = (l: Lead, t: Tpl): string | null => (t.channel === "email" ? l.email_masked : l.phone_bidx || null);
const blockCode = (l: Lead, t: Tpl): string | null =>
  contactOf(l, t) === null ? "no_contact" : minors.has(l.id) ? "minor_marketing" : !l.optIn.includes(t.consent_purpose) ? "no_opt_in" : null;

function audience(st: LeadsState, who: Who, c: FakeCampaign, t: Tpl): { in_view: number; left_out: Count[]; audience: number | null } {
  if (c.fixed) return c.fixed;
  const view = st.leads.filter((l) => !l.duplicate_of && !l.restricted && matches(st, who, l, c.filters));
  const seen = new Set<string>();
  const left = new Map<string, number>();
  for (const l of view) {
    let code = blockCode(l, t);
    const contact = contactOf(l, t);
    if (!code && contact) {
      if (seen.has(contact)) code = "same_contact";
      seen.add(contact);
    }
    if (code) left.set(code, (left.get(code) ?? 0) + 1);
  }
  const left_out = [...left].map(([code, n]) => ({ code, n })).sort((a, b) => ORDER.indexOf(a.code) - ORDER.indexOf(b.code));
  return { in_view: view.length, left_out, audience: view.length - left_out.reduce((s, x) => s + x.n, 0) };
}

const fields = (st: LeadsState, c: FakeCampaign) => {
  const t = templateOf(st, c.template_id);
  return {
    id: c.id, name: c.name, state: c.state, view_name: c.view_name, channel: t?.channel, language: t?.language, template_name: t?.name ?? null,
    created_by_name: nameOf(c.created_by), sent_by_name: nameOf(c.sent_by), created_at: c.created_at, updated_at: c.updated_at, scheduled_at: c.scheduled_at, sent_at: c.sent_at, stopped_at: c.stopped_at, audience: c.audience,
  };
};
const seenOf = (st: LeadsState, c: FakeCampaign): string => {
  const t = templateOf(st, c.template_id)?.updated_at ?? SEEDED;
  return c.state === "draft" && t > c.updated_at ? t : c.updated_at;
};

export function campaignRpc(st: LeadsState, name: string, a: Record<string, unknown>, who: Who, now: number): { status: number; data: unknown } | undefined {
  if (!/^(list_campaigns|campaign|(save|send|test|stop)_campaign)$/.test(name)) return undefined;
  const id = (a.p_id as string | null | undefined) ?? null;
  const send = /^(send|test|stop)_/.test(name);
  const denied = !has(who, "DIR", "ADM", "TL", "CNS", "TC", "DPO", "LDR", "SCR", "MOF", "ACC") && !marketing(who)
    ? "no_access" : !aal2(who) ? "mfa_required" : !marketing(who) ? "no_access" : send && !has(who, "MKM") ? "cannot_send" : null;
  const done = (key: string, extra: Record<string, unknown>) => ok({ [key]: false, ...extra });
  const verb = name === "save_campaign" ? "saved" : name === "send_campaign" ? "sent" : name === "test_campaign" ? "tested" : name === "stop_campaign" ? "stopped" : "granted";
  if (denied) {
    audit(st, "access_denied", "campaigns", id, { kind: "campaign", code: denied });
    return done(verb, { code: denied });
  }
  const c = campaigns.find((x) => x.id === id);

  if (name === "list_campaigns") {
    const rows = [...campaigns].sort((x, y) => (y.sent_at ?? y.created_at).localeCompare(x.sent_at ?? x.created_at) || x.id.localeCompare(y.id)).map((x) => ({
      ...fields(st, x),
      waiting: x.state === "draft" ? null : x.counts.waiting, sent: x.state === "draft" ? null : x.counts.sent, delivered: x.state === "draft" ? null : x.counts.delivered,
    }));
    return ok({ granted: true, may_send: has(who, "MKM"), campaigns: rows });
  }

  if (name === "campaign") {
    if (!c) return ok({ granted: true, code: "not_found" });
    const t = templateOf(st, c.template_id);
    const tcode = c.state === "draft" ? templateCode(t) : null;
    const d = c.state === "draft" && !tcode && t ? audience(st, who, c, t) : null;
    const tests = c.tests.reduce((s, x) => ({ waiting: s.waiting + x.waiting, sent: s.sent + x.sent, not_sent: [...s.not_sent, ...x.not_sent] }), { waiting: 0, sent: 0, not_sent: [] as Count[] });
    return ok({
      granted: true, may_send: has(who, "MKM"), seen: seenOf(st, c),
      campaign: { ...fields(st, c), filters: c.filters, subject: c.state === "draft" ? (t?.subject ?? null) : c.subject, text: c.state === "draft" ? (t?.body ?? "") : c.text, stopped_by_name: nameOf(c.stopped_by) },
      template: { id: c.template_id, usable: c.state === "draft" ? tcode === null : null, code: tcode },
      draft: d,
      figures: c.state === "draft" ? null : {
        audience: c.audience, left_out: c.left_out, waiting: c.counts.waiting, sent: c.counts.sent, delivered: c.counts.delivered, failed: c.counts.failed,
        replied: t?.channel === "email" ? null : c.counts.replied, not_sent: c.counts.not_sent, failed_codes: c.counts.failed_codes, leads_created: null, applications: null,
      },
      tests,
    });
  }

  if (name === "save_campaign") {
    const f = (a.p_fields ?? {}) as { name?: string; view_id?: string | null; template_id?: string };
    if (id) {
      if (!c) return done("saved", { code: "not_found" });
      if (c.state !== "draft") return done("saved", { code: "not_draft" });
      if (a.p_seen !== seenOf(st, c)) return done("saved", { code: "changed" });
    }
    const title = (f.name ?? "").trim();
    // eslint-disable-next-line no-control-regex
    if (title.length < 1 || title.length > 80 || /[\u0000-\u001f\u007f]/.test(title)) return done("saved", { code: "bad_name" });
    let view = c ? { name: c.view_name, filters: c.filters } : null;
    if (f.view_id !== null && f.view_id !== undefined) {
      const v = st.views.find((x) => x.id === f.view_id);
      if (!v) return done("saved", { code: "view_gone" });
      view = { name: v.name, filters: { ...v.filters } };
    }
    if (!view) return done("saved", { code: "view_gone" });
    const t = st.templates.find((x) => x.id === f.template_id);
    const code = templateCode(t);
    if (code) return done("saved", { code });
    if (c) {
      Object.assign(c, { name: title, view_name: view.name, filters: view.filters, template_id: t!.id, updated_at: stamp(now), fixed: undefined });
      audit(st, "update", "campaigns", c.id);
      return ok({ saved: true, id: c.id });
    }
    const made = blank(title, view.name, view.filters, t!.id, who.id, now);
    campaigns.push(made);
    audit(st, "insert", "campaigns", made.id);
    return ok({ saved: true, id: made.id });
  }

  if (!c) return done(verb, { code: "not_found" });
  if (name === "stop_campaign") {
    if (c.state !== "sent") return done("stopped", { code: "bad_state" });
    const n = c.counts.waiting;
    Object.assign(c, { state: "stopped", stopped_by: who.id, stopped_at: new Date(now).toISOString(), updated_at: stamp(now) });
    c.counts = { ...c.counts, waiting: 0, not_sent: n > 0 ? [...c.counts.not_sent, { code: "campaign_stopped", n }] : c.counts.not_sent };
    audit(st, "update", "campaigns", c.id);
    return ok({ stopped: true, id: c.id, n });
  }
  if (c.state !== "draft") return done(verb, { code: "not_draft" });
  if (a.p_seen !== seenOf(st, c)) return done(verb, { code: "changed" });
  const t = templateOf(st, c.template_id);
  const tcode = templateCode(t);
  if (tcode || !t) return done(verb, { code: tcode });

  if (name === "test_campaign") {
    const ref = String(a.p_enquiry_ref ?? "").trim().toUpperCase();
    const l = st.leads.find((x) => x.enquiry_ref === ref && !x.duplicate_of && !x.restricted);
    if (!l) return done("tested", { code: "no_profile" });
    const code = blockCode(l, t);
    if (code) return done("tested", { code });
    if (c.tests.some((x) => x.lead === l.id && x.waiting > 0)) return done("tested", { code: "test_waiting" });
    c.tests.push({ lead: l.id, waiting: 1, sent: 0, not_sent: [] });
    audit(st, "insert", "message_sends", c.id);
    return ok({ tested: true, id: randomUUID() });
  }

  const at = typeof a.p_at === "string" ? Date.parse(a.p_at) : now;
  if (at < now - 5 * 60_000 || at > now + 90 * 86_400_000) return done("sent", { code: "bad_time" });
  const d = audience(st, who, c, t);
  if (d.audience === null) return done("sent", { code: "too_many" });
  if (d.audience === 0) return done("sent", { code: "nobody" });
  if (campaigns.reduce((s, x) => s + x.counts.waiting, 0) + d.audience > QUEUE_LIMIT) return done("sent", { code: "too_many" });
  Object.assign(c, {
    state: "sent", text: t.body, subject: t.subject, scheduled_at: new Date(at).toISOString(), audience: d.audience, left_out: d.left_out, sent_by: who.id,
    sent_at: new Date(now).toISOString(), updated_at: stamp(now), counts: { ...noCounts(), waiting: d.audience },
  });
  audit(st, "update", "campaigns", c.id);
  return ok({ sent: true, id: c.id, audience: d.audience });
}

const blank = (name: string, view_name: string, filters: Record<string, string>, template_id: string, by: string, now: number): FakeCampaign => ({
  id: randomUUID(), name, view_name, filters, template_id, state: "draft", created_by: by, created_at: new Date(now).toISOString(), updated_at: stamp(now),
  scheduled_at: null, sent_at: null, sent_by: null, stopped_at: null, stopped_by: null, text: "", subject: null, audience: null, left_out: [], counts: noCounts(), tests: [],
});

/**
 * base: a saved view, an approved marketing text, and consent on the fake leads so that of the seven, one is under 18, one has not
 * agreed and two share a number: four are the audience. states: one campaign in each state the pages can show.
 */
export function seedCampaigns(st: LeadsState, what: string, now: number): void {
  const text = (code: string, name: string, over: Partial<Tpl>): Tpl => ({
    id: randomUUID(), code, name, channel: "sms", language: "en", category: "marketing", subject: null, body: `${name} at the college. Ref {{ref}} Stop: {{withdraw}}`, variable_count: 0,
    consent_purpose: "marketing_sms", dlt_template_id: "1107170000000000077", dlt_header: "NEWAGE", dlt_category: "promotional", wa_template_name: null, wa_approval_status: null, system_use: null, active: true, ...over,
  });
  const news = text("open_day_news", "Open day news", {});
  const hindi = text("open_day_hi", "खुला दिवस", { language: "hi", body: "कॉलेज में खुला दिवस है। Ref {{ref}} बंद करें: {{withdraw}}" });
  const old = text("old_offer", "Old offer", { active: false });
  st.templates.push(news, hindi, old);
  st.views.push({ id: randomUUID(), name: "Kerala enquiries", filters: { state: "Kerala" }, team_id: null, owner_id: EXECUTIVE });
  for (const n of [0, 1, 2, 3, 4, 6]) st.leads[n]!.optIn.push("marketing_sms");
  minors.add(st.leads[6]!.id);
  if (what !== "states") return;

  const H = 3600_000;
  const add = (name: string, ago: number, over: Partial<FakeCampaign>, tpl = news): void => {
    campaigns.push({ ...blank(name, "Kerala enquiries", { state: "Kerala" }, tpl.id, EXECUTIVE, now - ago), ...over });
  };
  const left = [{ code: "minor_marketing", n: 210 }, { code: "no_opt_in", n: 400 }, { code: "withdrawn", n: 135 }];
  const sentAt = (hoursAgo: number, at: number, over: Partial<FakeCampaign>): Partial<FakeCampaign> => ({
    state: "sent", text: news.body, audience: 495, left_out: left, sent_by: MANAGER, sent_at: new Date(now - hoursAgo * H).toISOString(), scheduled_at: new Date(at).toISOString(), ...over,
  });
  add("Open day for Kerala", 1 * H, { fixed: { in_view: 1240, left_out: left, audience: 495 } });
  add("Scholarship news", 2 * H, sentAt(50, now - 50 * H, {
    counts: { waiting: 0, sent: 480, delivered: 460, failed: 12, replied: 31, not_sent: [{ code: "dnd", n: 9 }, { code: "no_opt_in", n: 6 }], failed_codes: [{ code: "dlt_rejected", n: 8 }, { code: "lease_expired", n: 4 }] },
  }));
  add("Counselling week", 3 * H, sentAt(2, now - 2 * H, { counts: { ...noCounts(), waiting: 120, sent: 375, delivered: 300 } }));
  add("Hostel visit day", 4 * H, sentAt(1, now + 72 * H, { counts: { ...noCounts(), waiting: 495 } }));
  add("Fee waiver", 5 * H, sentAt(30, now - 30 * H, {
    state: "stopped", stopped_by: MANAGER, stopped_at: new Date(now - 29 * H).toISOString(),
    counts: { ...noCounts(), sent: 200, delivered: 190, not_sent: [{ code: "campaign_stopped", n: 295 }] },
  }));
  add("Nobody to send to", 6 * H, { fixed: { in_view: 12, left_out: [{ code: "no_opt_in", n: 12 }], audience: 0 } });
  add("The whole college", 7 * H, { fixed: { in_view: 48_000, left_out: [{ code: "no_opt_in", n: 2000 }], audience: null } });
  add("Last year offer", 8 * H, {}, old);
  // Nothing of these two is counted as sent: our own checks refused every message, and the one person reached was erased since.
  add("No register yet", 10 * H, sentAt(60, now - 60 * H, { counts: { ...noCounts(), not_sent: [{ code: "dnd_not_configured", n: 495 }] } }));
  add("One person", 11 * H, sentAt(70, now - 70 * H, { audience: 1, left_out: [] }));
  // Pressed five hours ago for a start two hours later, which has passed.
  add("Early reminder", 9 * H, sentAt(5, now - 3 * H, { counts: { ...noCounts(), sent: 495, delivered: 480 } }));
}
