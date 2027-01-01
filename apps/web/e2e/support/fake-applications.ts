// The application functions of R2-M2 for the end-to-end run, answering as the SQL does (20261223110100_application_forms.sql):
// the same codes, the same order of checks. The pgTAP tests prove the real ones; this proves nothing about the database.
import { randomUUID } from "node:crypto";
import { fieldType, FIXED_FIELDS, OWN_KEY, type FormDefinition, type FormField, type Words } from "@newage/core/forms";
import { SAMPLE_FORM } from "@newage/core/forms-sample";
import { shownKeys } from "../../lib/apply-fields";
import type { MyApplication } from "../../lib/apply-view";
import { COUNSELLOR, COUNSELLOR2, TEAM, type Lead } from "./fake-leads";

type Saved = { definition: FormDefinition; revision: number; updated_at: string };
type Published = Saved & { version: number; published_at: string };
export type FormsState = Record<string, { draft?: Saved | undefined; published: Published[] }>;

type Programme = { id: string; name: string; name_hi: string | null; level: string; listed: boolean };
type Who = { staff: boolean; roles: string[]; aal: string };

const AADHAAR = /(aadhaar|aadhar|adhaar|adhar|uidai)/;
const AADHAAR_HI = /आधार[\s\p{P}]*(नंबर|नम्बर|संख्या|कार्ड|नं)/u;
const namesAadhaar = (text: unknown): boolean => typeof text === "string" && (AADHAAR.test(text.toLowerCase()) || AADHAAR_HI.test(text));
const PROTECTED = /(\b(castes?|categor(y|ies)|disabilit(y|ies)|incomes?|religions?)\b|जाति|श्रेणी|(^|[^\u0900-\u097F])वर्ग|दिव्यांग|विकलांग|आमदनी|धर्म)/;

const textProblem = (t: Words | undefined, max: number): string | null =>
  !t ? "missing_label" : !t.en?.trim() || !t.hi?.trim() ? "missing_label" : t.en.length > max || t.hi.length > max ? "too_long" : null;

export function formProblem(d: FormDefinition, forPublish: boolean): string | null {
  if (!d || !Array.isArray(d.sections)) return "bad_shape";
  if (d.sections.length > 20) return "too_many";
  if (forPublish && d.sections.length === 0) return "empty_section";
  const ids = new Set<string>();
  const keys = new Set<string>();
  const choices = new Map<string, string[]>();
  let total = 0;
  for (const s of d.sections) {
    if (!/^[A-Za-z0-9_]{1,40}$/.test(s.id) || ids.has(s.id) || !Array.isArray(s.fields)) return "bad_shape";
    ids.add(s.id);
    const title = textProblem(s.title, 200);
    if (title) return title;
    if (namesAadhaar(s.title.en) || namesAadhaar(s.title.hi)) return "asks_aadhaar";
    if (s.fields.length > 40) return "too_many";
    if (forPublish && s.fields.length === 0) return "empty_section";
    for (const f of s.fields) {
      const fixed = FIXED_FIELDS.find((x) => x.key === f.key);
      let values: readonly string[] | null = null;
      if (fixed) {
        if ("type" in f || "options" in f) return "bad_shape";
        values = fixed.options;
      } else if (OWN_KEY.test(f.key)) {
        if (!f.type || !["text", "long_text", "number", "date", "choice", "yesno"].includes(f.type)) return "bad_shape";
        if (f.type === "choice") {
          if (!Array.isArray(f.options) || f.options.length === 0) return "bad_options";
          if (f.options.length > 30) return "too_many";
          const seen: string[] = [];
          for (const o of f.options) {
            if (!o.value?.trim() || o.value.length > 200 || seen.includes(o.value)) return "bad_options";
            const problem = textProblem(o, 200);
            if (problem) return problem;
            if (namesAadhaar(o.value) || namesAadhaar(o.en) || namesAadhaar(o.hi)) return "asks_aadhaar";
            seen.push(o.value);
          }
          values = seen;
        } else if (f.options) return "bad_options";
        else if (f.type === "yesno") values = ["yes", "no"];
      } else return "unknown_field";
      if (keys.has(f.key)) return "duplicate_field";
      if (f.key === "apaar_id" && f.required) return "apaar_required";
      const words = textProblem(f.label, 200) ?? (f.help ? textProblem(f.help, 500) : null);
      if (words) return words;
      if ([f.label.en, f.label.hi, f.help?.en, f.help?.hi].some(namesAadhaar)) return "asks_aadhaar";
      if (!fixed && (PROTECTED.test(f.label.en.toLowerCase()) || PROTECTED.test(f.label.hi.toLowerCase()))) return "use_own_field";
      if (f.show_if && !choices.get(f.show_if.field)?.includes(f.show_if.value)) return "bad_condition";
      keys.add(f.key);
      if (values) choices.set(f.key, [...values]);
      if (++total > 150) return "too_many";
    }
  }
  return null;
}

const FORM_RPCS = ["list_application_forms", "get_application_form", "save_application_form", "publish_application_form"];

export function formsRpc(st: FormsState, programmes: Programme[], name: string, a: Record<string, unknown>, who: Who): unknown {
  if (!FORM_RPCS.includes(name)) return undefined;
  const code = who.staff && who.aal !== "aal2" ? "mfa_required" : who.roles.includes("ADM") ? null : "not_permitted";
  const flag = name === "save_application_form" ? "saved" : name === "publish_application_form" ? "published" : "granted";
  const no = (c: string, more: Record<string, unknown> = {}) => ({ [flag]: false, code: c, ...more });
  if (code) return no(code);

  if (name === "list_application_forms") {
    return {
      granted: true, code: "ok",
      programmes: [...programmes].sort((x, y) => x.name.localeCompare(y.name)).map((p) => {
        const f = st[p.id];
        const last = f?.published.at(-1);
        return {
          programme_id: p.id, name: { en: p.name, hi: p.name_hi ?? p.name }, level: p.level, listed: p.listed,
          draft: f?.draft ? { revision: f.draft.revision, updated_at: f.draft.updated_at } : null,
          published: last ? { version: last.version, published_at: last.published_at } : null,
        };
      }),
    };
  }

  const id = String(a.p_programme_id);
  if (!programmes.some((p) => p.id === id)) return no("not_found");
  const form = (st[id] ??= { published: [] });
  const last = form.published.at(-1);
  const current = form.draft?.revision ?? last?.revision ?? 0;
  if (name === "get_application_form") {
    return {
      granted: true, code: "ok", programme_id: id, definition: form.draft?.definition ?? last?.definition ?? { sections: [] }, revision: current,
      source: form.draft ? "draft" : last ? "published" : "empty", published_version: last?.version ?? null, published_at: last?.published_at ?? null,
    };
  }
  if (name === "save_application_form") {
    const problem = formProblem(a.p_definition as FormDefinition, false);
    if (problem) return no(problem);
    if (a.p_revision !== current) return no("changed", { revision: current });
    form.draft = { definition: a.p_definition as FormDefinition, revision: current + 1, updated_at: new Date().toISOString() };
    return { saved: true, code: "ok", revision: current + 1 };
  }
  if (!form.draft || a.p_revision !== form.draft.revision) return no("changed");
  const problem = formProblem(form.draft.definition, true);
  if (problem) return no(problem);
  const version = (last?.version ?? 0) + 1;
  form.published.push({ ...form.draft, version, published_at: new Date().toISOString() });
  form.draft = undefined;
  return { published: true, code: "ok", version };
}

// ---- the applicant's functions (20261223110200_application_writes.sql) -------------------------------------------------

type Intake = { id: string; academic_year: string; opens_on: string | null; closes_on: string | null };
type Consent = { leadId: string; purpose: string; kind: string; noticeId: string; channel: string; retiredAt?: string; at?: string };
// Every status a row may hold. A spec moves a sent application on, as the college would (`/__test/application-set`).
type Status = MyApplication["status"] | "shortlisted" | "waitlisted" | "rejected";
type AppRow = { feeCharged?: boolean; dates?: Partial<MyApplication["dates"]>; id: string; leadId: string; intakeId: string; programmeIds: string[]; status: Status; number: string | null; submittedAt: string | null; updatedAt: string; answers: Record<string, unknown>; resumeKey: string | null; quota?: string; minor?: boolean; closed?: boolean };
/** A fixed field is the profile's and is shared by its applications; a college's own question is one application's answer. */
export type FakeMessage = { id: string; leadId: string; direction: "inbound" | "outbound"; kind: "whatsapp" | "sms" | "email"; body_enc: string | null; subject_id: string; delivery_status: string | null; occurred_at: string };
/** What a parent linked by an adult may see besides the name and the reference (api.linked_profile), by lead. */
export type LinkedFacts = { fees_due: unknown[]; payments: unknown[]; offers: unknown[] };
export type ApplyState = { apps: AppRow[]; profiles: Record<string, Record<string, unknown>>; messages: FakeMessage[]; linked: Record<string, LinkedFacts> };
export const freshApply = (): ApplyState => ({ apps: [], profiles: {}, messages: [], linked: {} });

/** app.applicant_status: a decision is not told by a status. */
const told = (s: Status): MyApplication["status"] => (s === "shortlisted" || s === "waitlisted" || s === "rejected" ? "under_review" : s);
const datesOf = (row: AppRow): MyApplication["dates"] => ({
  enquired_at: "2026-11-02T05:00:00.000Z", verified_at: "2026-11-02T05:05:00.000Z", submitted_at: row.submittedAt, fee_paid_at: null, documents_at: null, offer_at: null,
  accepted_at: null, fee_received_at: null, checks_at: null, confirmed_at: null, withdrawn_at: null, offer_expires_at: null, ...row.dates,
});

export type ApplyEnv = {
  apply: ApplyState;
  forms: FormsState;
  programmes: Programme[];
  intakes: Intake[];
  consents: Consent[];
  notices: { id: string; version: number; language: string }[];
  /** The profiles this person owns. */
  owned: string[];
};

const today = (): string => new Date().toISOString().slice(0, 10);
const isOpen = (i: Intake | undefined): boolean => !!i?.opens_on && i.opens_on <= today() && (!i.closes_on || i.closes_on >= today());
const takes = (e: ApplyEnv, id: string): boolean => e.programmes.some((p) => p.id === id && p.listed) && (e.forms[id]?.published.length ?? 0) > 0;
const programmeRef = (e: ApplyEnv, id: string) => {
  const p = e.programmes.find((x) => x.id === id)!;
  return { id, name: { en: p.name, hi: p.name_hi ?? p.name }, level: p.level };
};
const consented = (e: ApplyEnv, leadId: string): boolean => {
  const last = e.consents.filter((c) => c.leadId === leadId && c.purpose === "application_processing").at(-1);
  return !!last && last.kind === "given" && !last.retiredAt;
};

type Merged = FormField & { conditions: { field: string; value: string }[] };
function formOf(e: ApplyEnv, app: AppRow): { id: string; title: Words; fields: Merged[] }[] {
  const sections: { id: string; title: Words; fields: Merged[] }[] = [];
  const seen = new Map<string, Merged>();
  for (const programme of app.programmeIds) {
    for (const s of e.forms[programme]?.published.at(-1)?.definition.sections ?? []) {
      const section = sections.find((x) => x.id === s.id) ?? (sections.push({ id: s.id, title: s.title, fields: [] }), sections.at(-1)!);
      for (const f of s.fields) {
        const had = seen.get(f.key);
        if (had) {
          had.required ||= f.required;
          had.conditions = had.conditions.length === 0 || !f.show_if ? [] : [...had.conditions, f.show_if];
          continue;
        }
        const merged: Merged = { ...f, conditions: f.show_if ? [f.show_if] : [] };
        seen.set(f.key, merged);
        section.fields.push(merged);
      }
    }
  }
  return sections;
}

const fixedField = (key: string) => FIXED_FIELDS.find((x) => x.key === key);
const storeOf = (e: ApplyEnv, app: AppRow, key: string): Record<string, unknown> => (fixedField(key) ? (e.apply.profiles[app.leadId] ??= {}) : app.answers);
const valueOf = (e: ApplyEnv, app: AppRow, key: string): unknown => storeOf(e, app, key)[key];
const lockedKey = (e: ApplyEnv, app: AppRow, key: string): boolean =>
  !!fixedField(key) && valueOf(e, app, key) !== undefined && e.apply.apps.some((a) => a.id !== app.id && a.leadId === app.leadId && a.status !== "draft" && formOf(e, a).some((s) => s.fields.some((f) => f.key === key)));

function missingOf(e: ApplyEnv, app: AppRow): { section: string; key: string }[] {
  const sections = formOf(e, app);
  const shown = shownKeys(
    sections.flatMap((s) => s.fields).map((f) => ({ key: f.key, show_if: f.conditions })),
    (k) => String(valueOf(e, app, k) ?? ""),
  );
  return sections.flatMap((s) => s.fields.filter((f) => f.required && shown.has(f.key) && valueOf(e, app, f.key) === undefined).map((f) => ({ section: s.id, key: f.key })));
}

function lockDraft(e: ApplyEnv, app: AppRow | undefined): string | null {
  if (!app || !e.owned.includes(app.leadId)) return "no_access";
  if (app.status !== "draft") return "already_submitted";
  if (!consented(e, app.leadId)) return "consent_needed";
  return isOpen(e.intakes.find((i) => i.id === app.intakeId)) ? null : "closed";
}

const choiceProblem = (e: ApplyEnv, ids: string[]): string | null =>
  ids.length < 1 || ids.length > 3 || new Set(ids).size !== ids.length ? "bad_choice" : ids.every((id) => takes(e, id)) ? null : "programme_closed";

export function applicantRpc(e: ApplyEnv, name: string, a: Record<string, unknown>): unknown {
  const app = e.apply.apps.find((x) => x.id === a.p_application_id);
  const lead = String(a.p_lead_id);
  const view = (row: AppRow) => ({
    id: row.id, lead_id: row.leadId, status: told(row.status), application_number: row.number, academic_year: e.intakes.find((i) => i.id === row.intakeId)?.academic_year,
    programmes: row.programmeIds.map((id) => programmeRef(e, id)), submitted_at: row.submittedAt, updated_at: row.updatedAt,
  });
  switch (name) {
    case "application_options":
      if (!e.owned.includes(lead)) return { granted: false, code: "no_access" };
      return {
        granted: true, consent: consented(e, lead),
        intakes: e.intakes.filter(isOpen).map((i) => ({ id: i.id, academic_year: i.academic_year, closes_on: i.closes_on })),
        programmes: e.programmes.filter((p) => takes(e, p.id)).map((p) => programmeRef(e, p.id)),
      };
    case "my_applications":
      return e.apply.apps.filter((x) => e.owned.includes(x.leadId)).map((x) => ({
        ...view(x), resume_key: x.resumeKey, resume_section: formOf(e, x).find((s) => s.fields.some((f) => f.key === x.resumeKey))?.id ?? null,
        fee_charged: x.feeCharged === true, dates: datesOf(x),
      }));
    case "my_messages":
      if (!e.owned.includes(lead)) return { granted: false, code: "no_access" };
      return {
        granted: true,
        messages: e.apply.messages.filter((m) => m.leadId === lead).sort((x, y) => x.occurred_at.localeCompare(y.occurred_at))
          .map((m) => ({ id: m.id, direction: m.direction, kind: m.kind, body_enc: m.body_enc, subject_id: m.subject_id, delivery_status: m.delivery_status, occurred_at: m.occurred_at })),
      };
    case "start_application": {
      const ids = (a.p_programme_ids as string[]) ?? [];
      const intake = e.intakes.find((i) => i.id === a.p_intake_id);
      const code = !e.owned.includes(lead) ? "no_access" : !consented(e, lead) ? "consent_needed" : !isOpen(intake) ? "closed" : choiceProblem(e, ids);
      if (code) return { started: false, code };
      const had = e.apply.apps.find((x) => x.leadId === lead && x.intakeId === intake!.id);
      if (had?.status === "draft") return { started: true, id: had.id };
      if (had && ids.some((id) => had.programmeIds.includes(id))) return { started: false, code: "duplicate" };
      const row: AppRow = { id: randomUUID(), leadId: lead, intakeId: intake!.id, programmeIds: ids, status: "draft", number: null, submittedAt: null, updatedAt: new Date().toISOString(), answers: {}, resumeKey: null };
      e.apply.apps.push(row);
      return { started: true, id: row.id };
    }
    case "set_programme_choices": {
      const ids = (a.p_programme_ids as string[]) ?? [];
      const code = lockDraft(e, app) ?? choiceProblem(e, ids);
      if (code) return { saved: false, code };
      app!.programmeIds = ids;
      return { saved: true, code: "ok" };
    }
    case "give_application_consent": {
      if (!e.owned.includes(lead)) return { status: "no_access" };
      const notice = e.notices.find((n) => n.id === a.p_notice_id);
      if (!notice || e.notices.some((n) => n.language === notice.language && n.version > notice.version)) return { status: "notice_changed" };
      e.consents.push({ leadId: lead, purpose: "application_processing", kind: "given", noticeId: notice.id, channel: "portal", at: new Date().toISOString() });
      return { status: "given" };
    }
    case "get_my_application": {
      if (!app || !e.owned.includes(app.leadId)) return { granted: false, code: "no_access" };
      return {
        granted: true,
        application: { ...view(app), intake_id: app.intakeId },
        consent: consented(e, app.leadId),
        open: isOpen(e.intakes.find((i) => i.id === app.intakeId)),
        sections: formOf(e, app).map((s) => ({
          id: s.id,
          title: s.title,
          fields: s.fields.map((f) => {
            const fixed = fixedField(f.key);
            const value = valueOf(e, app, f.key);
            return {
              key: f.key, type: fieldType(f), required: f.required, label: f.label, ...(f.help ? { help: f.help } : {}), show_if: f.conditions,
              options: fixed ? (fixed.options ?? []).map((v) => ({ value: v })) : (f.options ?? []), locked: lockedKey(e, app, f.key),
              ...(value === undefined ? {} : fixed?.sealed ? { sealed: value } : { value }),
            };
          }),
        })),
        missing: missingOf(e, app),
        resume_key: app.resumeKey,
      };
    }
    case "save_application_fields": {
      const code = lockDraft(e, app);
      if (code) return { saved: false, code };
      const [plain, sealed] = [(a.p_values ?? {}) as Record<string, unknown>, (a.p_sealed ?? {}) as Record<string, unknown>];
      const fields = formOf(e, app!).flatMap((s) => s.fields);
      const sent = [...Object.keys(plain).map((k) => [k, false] as const), ...Object.keys(sealed).map((k) => [k, true] as const)];
      if (sent.some(([k, s]) => !fields.some((f) => f.key === k) || (fixedField(k)?.sealed ?? false) !== s)) return { saved: false, code: "unknown_field" };
      const answers: Record<string, unknown> = {};
      for (const f of fields) {
        if (!(f.key in plain) && !(f.key in sealed)) continue;
        const value = f.key in sealed ? sealed[f.key] : plain[f.key];
        if (lockedKey(e, app!, f.key)) {
          answers[f.key] = { ok: false, code: "locked" };
          continue;
        }
        const empty = value === "" || (Array.isArray(value) && value.length === 0);
        if (empty) delete storeOf(e, app!, f.key)[f.key];
        // Marks are kept as numbers, and null for none, as the database keeps them.
        else storeOf(e, app!, f.key)[f.key] = Array.isArray(value) ? value.map((r: Record<string, string>) => ({ name: r.name, marks: r.marks ? Number(r.marks) : null, out_of: r.out_of ? Number(r.out_of) : null })) : value;
        answers[f.key] = { ok: true };
        app!.resumeKey = f.key;
      }
      app!.updatedAt = new Date().toISOString();
      return { saved: true, fields: answers };
    }
    case "submit_application": {
      const code = lockDraft(e, app) ?? (app!.programmeIds.every((id) => takes(e, id)) ? null : "programme_closed");
      if (code) return { submitted: false, code };
      const missing = missingOf(e, app!);
      if (missing.length > 0) return { submitted: false, code: "incomplete", missing };
      app!.status = "submitted";
      app!.submittedAt = new Date().toISOString();
      app!.number = `NA-A27-${String(e.apply.apps.filter((x) => x.status === "submitted").length).padStart(6, "0")}`;
      return { submitted: true, code: "ok", application_number: app!.number };
    }
    default:
      return undefined;
  }
}

/** Starts a test with applications open: an intake open today, the sample form published for the first programme and a short one for the second. */
export function seedApply(forms: FormsState, programmes: Programme[]): Intake {
  const day = (n: number): string => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const short: FormDefinition = {
    sections: [
      { id: "about", title: { en: "About you", hi: "आपके बारे में" }, fields: [{ key: "legal_name", required: true, label: { en: "Full name as on your certificates", hi: "प्रमाणपत्रों के अनुसार पूरा नाम" } }] },
      { id: "writing", title: { en: "Your writing", hi: "आपका लेखन" }, fields: [{ key: "q_poetry01", required: false, type: "text", label: { en: "A poet you like", hi: "आपके पसंदीदा कवि" } }] },
    ],
  };
  programmes.slice(0, 2).forEach((p, i) => {
    forms[p.id] = { published: [{ definition: structuredClone(i === 0 ? SAMPLE_FORM : short), revision: 1, updated_at: new Date().toISOString(), version: 1, published_at: new Date().toISOString() }] };
  });
  return { id: "44444444-4444-4444-8444-000000000009", academic_year: "2026-27", opens_on: day(-30), closes_on: day(60) };
}

// ---- the staff list (20261223120000_applications_list.sql) -------------------------------------------------------------

const OWNERS: Record<string, string> = { [COUNSELLOR]: "Ravi Counsellor", [COUNSELLOR2]: "Meera Counsellor" };
export type StaffEnv = { apply: ApplyState; programmes: Programme[]; intakes: Intake[]; leads: Lead[] };
const STAFF_RPCS = ["list_applications", "application_counts", "accessibility_support"];

export function staffApplicationsRpc(e: StaffEnv, name: string, a: Record<string, unknown>, who: Who & { id: string }): unknown {
  if (!STAFF_RPCS.includes(name)) return undefined;
  const has = (...roles: string[]) => who.roles.some((r) => roles.includes(r));
  const full = has("DIR", "SCR", "MOF");
  if (name === "accessibility_support") {
    const lead = e.leads.find((l) => l.id === a.p_lead_id && !l.restricted);
    if (!lead || !who.staff || who.aal !== "aal2" || !(full || (has("CNS") && lead.owner_id === who.id))) return { granted: false, code: "no_access" };
    return { granted: true, code: "ok", needs_support: e.apply.profiles[lead.id]?.["accessibility_support"] === "yes" };
  }
  const f = (a.p_filters ?? {}) as Record<string, string | undefined>;
  const code = !who.staff || !has("DIR", "TL", "CNS", "SCR", "MOF") ? "no_access" : who.aal !== "aal2" ? "mfa_required" : f["category"] && !full ? "not_permitted" : null;
  if (code) return { granted: false, code };
  const seen = e.apply.apps.flatMap((app) => {
    const lead = e.leads.find((l) => l.id === app.leadId && !l.restricted);
    if (!lead) return [];
    const mine = has("DIR") || (has("TL") && lead.team_id === TEAM) || (has("CNS") && lead.owner_id === who.id)
      || (has("SCR") && ["fee_paid", "under_scrutiny"].includes(app.status) && app.programmeIds.includes(e.programmes[0]!.id))
      || (has("MOF") && app.programmeIds.includes(e.programmes[1]!.id));
    const search = f["q"]?.toLowerCase();
    const matches = mine
      && (!f["programme_id"] || app.programmeIds.includes(f["programme_id"]))
      && (!f["intake_id"] || app.intakeId === f["intake_id"])
      && (!f["quota"] || app.quota === f["quota"])
      && (!f["minor"] || String(app.minor === true) === f["minor"])
      && (!search || !!app.number?.toLowerCase().startsWith(search) || lead.enquiry_ref.toLowerCase().startsWith(search))
      && (!f["category"] || e.apply.profiles[lead.id]?.["category"] === f["category"]);
    return matches ? [{ app, lead }] : [];
  });
  if (name === "application_counts") {
    const counts: Record<string, number> = {};
    for (const { app } of seen) counts[app.status] = (counts[app.status] ?? 0) + 1;
    return { granted: true, code: "ok", counts };
  }
  const listed = seen.filter(({ app }) => !f["status"] || app.status === f["status"]).sort((x, y) => y.app.updatedAt.localeCompare(x.app.updatedAt));
  const from = Number(a.p_offset ?? 0);
  return {
    granted: true, code: "ok", total: listed.length,
    rows: listed.slice(from, from + Number(a.p_limit ?? 50)).map(({ app, lead }) => ({
      id: app.id, application_number: app.number, first_name: lead.first_name, last_name: lead.last_name,
      lead_id: has("DIR", "TL") || (has("CNS") && lead.owner_id === who.id) ? lead.id : null,
      programmes: app.programmeIds.map((id) => { const p = e.programmes.find((x) => x.id === id)!; return { id, name: { en: p.name, hi: p.name_hi ?? p.name } }; }),
      academic_year: e.intakes.find((i) => i.id === app.intakeId)?.academic_year ?? "", quota: app.quota ?? null, status: app.status,
      submitted_at: app.submittedAt, updated_at: app.updatedAt, owner_name: OWNERS[lead.owner_id ?? ""] ?? null, minor: app.minor === true,
    })),
  };
}

/** Three applications on the seeded leads: Ravi's submitted and draft ones (the draft under 18), and Meera's one in scrutiny. */
export function seedStaffApplications(apply: ApplyState, programmes: Programme[], intakeId: string, leads: Lead[]): void {
  const [asha, vikram, neha] = ["Asha", "Vikram", "Neha"].map((n) => leads.find((l) => l.first_name === n)!);
  const [first, second] = [programmes[0]!.id, programmes[1]!.id];
  const at = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString();
  const row = (n: number, lead: Lead, programmeIds: string[], status: AppRow["status"], quota: string, days: number, minor = false): AppRow => ({
    id: `abababab-abab-4bab-8bab-${String(n).padStart(12, "0")}`, leadId: lead.id, intakeId, programmeIds, status, quota, minor,
    number: status === "draft" ? null : `NA-A27-${String(n).padStart(6, "0")}`, submittedAt: status === "draft" ? null : at(days), updatedAt: at(days), answers: {}, resumeKey: null,
  });
  apply.apps = [row(1, asha!, [first, second], "submitted", "general", 1), row(2, vikram!, [second], "draft", "management", 2, true), row(3, neha!, [first], "under_scrutiny", "nri", 3)];
  apply.profiles[asha!.id] = { category: "sc", accessibility_support: "yes" };
  apply.profiles[neha!.id] = { category: "obc_ncl" };
}
