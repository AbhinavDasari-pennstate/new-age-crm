// The application functions of R2-M2 for the end-to-end run, answering as the SQL does (20261223110100_application_forms.sql):
// the same codes, the same order of checks. The pgTAP tests prove the real ones; this proves nothing about the database.
import { FIXED_FIELDS, OWN_KEY, type FormDefinition, type Words } from "@newage/core/forms";

type Saved = { definition: FormDefinition; revision: number; updated_at: string };
type Published = Saved & { version: number; published_at: string };
export type FormsState = Record<string, { draft?: Saved | undefined; published: Published[] }>;

type Programme = { id: string; name: string; name_hi: string | null; level: string; listed: boolean };
type Who = { staff: boolean; roles: string[]; aal: string };

const AADHAAR = /(aadhaar|aadhar|adhaar|adhar|uidai)/;
const AADHAAR_HI = /आधार[\s\p{P}]*(नंबर|नम्बर|संख्या|कार्ड|नं)/u;
const namesAadhaar = (text: unknown): boolean => typeof text === "string" && (AADHAAR.test(text.toLowerCase()) || AADHAAR_HI.test(text));
const PROTECTED = /(\b(castes?|disabilit(y|ies)|incomes?|religions?)\b|जाति|दिव्यांग|विकलांग|आमदनी|धर्म)/;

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
