// The template functions of PostgREST (api.list_templates, api.save_template, api.move_template) for the end-to-end run, in memory.
// They mirror supabase/migrations/20270101210000_template_approval.sql (pgTAP proves the real ones): who may draft, who may publish,
// the states and moves, the codes, and that a move is refused when the text changed since it was read.
import { randomUUID } from "node:crypto";
import { aal2, audit, has, marketing, nameOf, ok, type LeadsState, type Tpl, type Who } from "./fake-leads";

const manages = (who: Who): boolean => has(who, "ADM") || marketing(who);
const publishes = (who: Who): boolean => has(who, "ADM", "MKM");
const adminText = (use: unknown): boolean => use === "otp_fallback" || use === "breach_notice";
const nz = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

let ticks = 0;
// updated_at with microseconds, as the database writes it: a move sends the exact string back.
const stamp = (): string => new Date().toISOString().replace("Z", `${String((ticks += 1) % 1000).padStart(3, "0")}+00:00`);
const SEEDED = "2026-12-01T00:00:00.000000+00:00";
const updatedAt = (t: Tpl): string => t.updated_at ?? SEEDED;

/** app.template_state: WhatsApp has Meta's word; else the approval, and a row from before reads as it was read then. */
export const stateOf = (t: Tpl): string | null =>
  t.channel === "whatsapp" ? t.wa_approval_status : (t.approval_status ?? (t.channel === "email" || (t.dlt_template_id && t.dlt_header && t.dlt_category) ? "approved" : "draft"));

/** app.template_registered: approved, with what its channel needs. Every fake that sends asks this. */
export const registered = (t: Tpl): boolean =>
  stateOf(t) === "approved" && (t.channel === "sms" ? Boolean(t.dlt_template_id && t.dlt_header && t.dlt_category) : t.channel === "whatsapp" ? Boolean(t.wa_template_name) : true);

// The column checks of app.templates that a typed value can break.
function broken(t: Tpl): string | null {
  if (!/^[a-z][a-z0-9_]{0,40}$/.test(t.code)) return "templates_code_check";
  if (t.name.length < 1 || t.name.length > 80) return "templates_name_check";
  if (t.subject !== null && t.subject.length > 200) return "templates_subject_check";
  if (t.dlt_template_id !== null && !/^[0-9]{10,25}$/.test(t.dlt_template_id)) return "templates_dlt_template_id_check";
  if (t.dlt_header !== null && !/^[A-Za-z0-9]{3,11}$/.test(t.dlt_header)) return "templates_dlt_header_check";
  if (t.wa_template_name !== null && !/^[a-z][a-z0-9_]{0,100}$/.test(t.wa_template_name)) return "templates_wa_template_name_check";
  if (t.channel === "sms" && t.dlt_category && (t.category === "marketing") !== (t.dlt_category === "promotional")) return "templates_dlt_class";
  // templates_system_use: the messages about documents and about a lost seat are utility texts with no values, for application processing.
  if ((t.system_use === "document_deficiency" || t.system_use === "seat_lost") && (t.category !== "utility" || t.consent_purpose !== "application_processing" || t.variable_count !== 0)) return "templates_system_use";
  return null;
}

function save(st: LeadsState, who: Who, a: Record<string, unknown>) {
  if (!aal2(who)) return ok({ saved: false, code: "mfa_required" });
  const refuse = (code: string) => {
    audit(st, "access_denied", "templates", (a.p_id as string | null) ?? null, { kind: "template", code });
    return ok({ saved: false, code });
  };
  if (!manages(who)) return refuse("no_access");
  const f = (a.p_fields ?? {}) as Record<string, string | boolean>;
  if (!publishes(who) && (nz(f.dlt_template_id) || (nz(f.wa_approval_status) ?? "draft") !== "draft" || f.active === true)) return refuse("cannot_publish");
  const draft = !publishes(who) || f.approval_status === "draft";
  const prev = st.templates.find((t) => t.id === a.p_id);
  if (a.p_id && !prev) return ok({ saved: false, code: "not_found" });
  if ((adminText(f.system_use) || adminText(prev?.system_use)) && !has(who, "ADM")) return refuse("setup_only");
  const channel = f.channel as Tpl["channel"];
  const body = String(f.body ?? "");
  const count = channel === "sms" ? body.split("{#var#}").length - 1 : new Set(body.match(/\{\{\d+\}\}/g) ?? []).size;
  if ((body.match(/\{\{(\d+)\}\}/g) ?? []).some((x) => Number(x.slice(2, -2)) > count)) return ok({ saved: false, code: "bad_variables" });
  if (!nz(f.system_use) && !body.includes("{{ref}}")) return ok({ saved: false, code: "needs_reference" });
  if (f.category === "marketing" && !body.includes("{{withdraw}}")) return ok({ saved: false, code: "needs_withdraw_link" });
  if (f.category !== "marketing" && body.includes("{{withdraw}}")) return ok({ saved: false, code: "withdraw_link_not_allowed" });
  const purpose = f.category === "marketing" ? `marketing_${channel}` : f.system_use === "draft_reminder" ? "application_processing" : String(f.consent_purpose || "counselling_contact");
  if (prev && (prev.code !== f.code || prev.channel !== channel || prev.language !== f.language)) return ok({ saved: false, code: "bad_change" });
  const held = prev ? ["submitted", "approved", "paused"].includes(stateOf(prev) ?? "") : false;
  if (prev && held && (draft || body !== prev.body || nz(f.subject) !== prev.subject || f.category !== prev.category || nz(f.system_use) !== prev.system_use)) return ok({ saved: false, code: "locked" });
  if (!prev && st.templates.some((t) => t.code === f.code && t.language === f.language)) return ok({ saved: false, code: "duplicate" });
  const wa = channel === "whatsapp" ? (draft ? "draft" : nz(f.wa_approval_status)) : null;
  const t: Tpl = {
    ...prev,
    id: prev?.id ?? randomUUID(), code: String(f.code), name: String(f.name), channel, language: f.language as Tpl["language"], category: f.category as Tpl["category"], subject: nz(f.subject), body,
    variable_count: count, consent_purpose: purpose, dlt_template_id: draft ? null : nz(f.dlt_template_id), dlt_header: nz(f.dlt_header), dlt_category: nz(f.dlt_category),
    wa_template_name: nz(f.wa_template_name), wa_approval_status: wa, system_use: nz(f.system_use), active: !draft && (f.active === undefined ? (prev?.active ?? true) : f.active === true),
    approval_status: held ? (prev?.approval_status ?? null) : draft && channel !== "whatsapp" ? "draft" : null,
    submitted_at: held ? (prev?.submitted_at ?? null) : null, submitted_by: held ? (prev?.submitted_by ?? null) : null,
    decided_at: held ? (prev?.decided_at ?? null) : null, decided_by: held ? (prev?.decided_by ?? null) : null, decision_note: held ? (prev?.decision_note ?? null) : null,
    created_by: prev ? (prev.created_by ?? null) : who.id, updated_at: stamp(),
  };
  const rule = broken(t);
  if (rule) return ok({ saved: false, code: "invalid", constraint: rule });
  st.templates = [...st.templates.filter((x) => x.id !== t.id), t];
  audit(st, prev ? "update" : "insert", "templates", t.id);
  return ok({ saved: true, id: t.id });
}

const TO: Record<string, string> = { submit: "submitted", approve: "approved", reject: "rejected", pause: "paused", reopen: "draft" };

function move(st: LeadsState, who: Who, a: Record<string, unknown>) {
  const id = String(a.p_id);
  const refuse = (code: string) => {
    audit(st, "access_denied", "templates", id, { kind: "template", code });
    return ok({ moved: false, code });
  };
  if (!aal2(who)) return refuse("mfa_required");
  if (!publishes(who)) return refuse(manages(who) ? "cannot_publish" : "no_access");
  const action = String(a.p_action);
  if (!["submit", "approve", "reject", "pause", "reopen", "off", "on"].includes(action)) return ok({ moved: false, code: "invalid" });
  const t = st.templates.find((x) => x.id === id);
  if (!t) return ok({ moved: false, code: "not_found" });
  if (adminText(t.system_use) && !has(who, "ADM")) return refuse("setup_only");
  if (a.p_seen !== updatedAt(t)) return ok({ moved: false, code: "changed" });
  const state = stateOf(t) ?? "";
  const allowed =
    action === "submit" ? t.channel !== "email" && state === "draft"
    : action === "approve" ? ["draft", "submitted", "paused"].includes(state)
    : action === "reject" ? state === "submitted"
    : action === "pause" ? t.channel === "whatsapp" && state === "approved"
    : action === "reopen" ? ["submitted", "approved", "paused"].includes(state)
    : state === "approved";
  if (!allowed) return ok({ moved: false, code: "bad_state" });
  const f = (a.p_fields ?? {}) as Record<string, string>;
  const next: Tpl = { ...t, active: action === "approve" || action === "on", updated_at: stamp() };
  let note: string | null = null;
  if (action === "reject") {
    note = (f.note ?? "").trim() || null;
    if (!note) return ok({ moved: false, code: "note_required" });
  }
  let missing: string | null = null;
  if (action === "reopen") next.dlt_template_id = null;
  if (action === "approve" && t.channel === "sms") {
    next.dlt_template_id = nz(f.dlt_template_id) ?? t.dlt_template_id;
    next.dlt_header = nz(f.dlt_header) ?? t.dlt_header;
    next.dlt_category = nz(f.dlt_category) ?? t.dlt_category;
    missing = !next.dlt_template_id ? "templates_dlt_template_id_check" : !next.dlt_header ? "templates_dlt_header_check" : !next.dlt_category ? "templates_dlt_category_check" : null;
  }
  if (action === "approve" && t.channel === "whatsapp") {
    next.wa_template_name = nz(f.wa_template_name) ?? t.wa_template_name;
    missing = next.wa_template_name ? null : "templates_wa_template_name_check";
  }
  const rule = missing ?? broken(next);
  if (rule) return ok({ moved: false, code: "invalid", constraint: rule });
  if (next.active && next.system_use && st.templates.some((x) => x.id !== id && x.active && x.system_use === next.system_use && x.channel === next.channel && x.language === next.language))
    return ok({ moved: false, code: "use_taken" });
  const to = TO[action] ?? null;
  if (to && t.channel === "whatsapp") next.wa_approval_status = to;
  if (to && t.channel !== "whatsapp") next.approval_status = to as Tpl["approval_status"];
  if (action === "submit") Object.assign(next, { submitted_at: new Date().toISOString(), submitted_by: who.id });
  if (action === "reopen") Object.assign(next, { submitted_at: null, submitted_by: null });
  if (["approve", "reject", "pause"].includes(action)) Object.assign(next, { decided_at: new Date().toISOString(), decided_by: who.id, decision_note: note });
  else if (action !== "off" && action !== "on") Object.assign(next, { decided_at: null, decided_by: null, decision_note: null });
  st.templates = st.templates.map((x) => (x.id === id ? next : x));
  audit(st, "update", "templates", id);
  return ok({ moved: true });
}

// Returns undefined for a name this module does not know.
export function templateRpc(st: LeadsState, name: string, a: Record<string, unknown>, who: Who): { status: number; data: unknown } | undefined {
  switch (name) {
    case "list_templates":
      return ok(
        st.templates
          .map((t) => ({
            ...t, registered: registered(t), state: stateOf(t), updated_at: updatedAt(t), decision_note: t.decision_note ?? null,
            created_by_name: nameOf(t.created_by ?? null), submitted_at: t.submitted_at ?? null, submitted_by_name: nameOf(t.submitted_by ?? null),
            decided_at: t.decided_at ?? null, decided_by_name: nameOf(t.decided_by ?? null),
          }))
          .sort((x, y) => x.channel.localeCompare(y.channel) || x.code.localeCompare(y.code) || x.language.localeCompare(y.language)),
      );
    case "save_template":
      return save(st, who, a);
    case "move_template":
      return move(st, who, a);
    default:
      return undefined;
  }
}
