// One change to a form definition, as the builder page makes it. Pure: it returns the new definition or a short code, and
// never changes the one it was given. The database checks every rule again (app.form_problem); this one says so sooner and
// adds what only an edit can know (the stored value of an option, a condition that the edit would leave looking forward).
import { FIELD_WORDS, OPTION_WORDS, YES_NO_WORDS } from "./labels";
import { FIXED_FIELDS, OWN_TYPES, type FieldType, type FormDefinition, type FormField, type Words } from "./lists";

export const LIMITS = { sections: 20, sectionFields: 40, fields: 150, options: 30, label: 200, help: 500 } as const;

export type OwnType = (typeof OWN_TYPES)[number];
export type Condition = { field: string; value: string };
/** What the builder's boxes hold for one field. `type` and `options` count for the college's own questions only. */
export type FieldInput = { label: Words; help?: Words; required: boolean; show_if?: Condition | null; type?: OwnType; options?: Words[] };

export type FormEdit =
  | { do: "add_section"; title: Words }
  | { do: "rename_section"; id: string; title: Words }
  | { do: "move_section"; id: string; by: -1 | 1 }
  | { do: "remove_section"; id: string }
  | { do: "add_fields"; section: string; keys: string[] }
  | { do: "add_own"; section: string; field: FieldInput }
  | { do: "change_field"; key: string; field: FieldInput }
  | { do: "move_field"; key: string; by: -1 | 1 }
  | { do: "remove_field"; key: string };

export type EditCode =
  | "not_found" | "missing_title" | "missing_label" | "missing_help" | "too_long" | "bad_type" | "bad_options" | "bad_condition" | "in_use"
  | "too_many_sections" | "too_many_fields" | "form_full" | "too_many_options" | "no_fields" | "unknown_field" | "duplicate_field" | "apaar_required";

export type EditResult = { ok: true; definition: FormDefinition } | { ok: false; code: EditCode };

class Refused extends Error {
  constructor(readonly code: EditCode) {
    super(code);
  }
}
const refuse = (code: EditCode): never => {
  throw new Refused(code);
};

const fixedField = (key: string) => FIXED_FIELDS.find((f) => f.key === key);
export const fieldType = (f: FormField): FieldType => fixedField(f.key)?.type ?? f.type ?? "text";
export const allFields = (d: FormDefinition): FormField[] => d.sections.flatMap((s) => s.fields);

/** The options of a choice or a yes or no, in order, with their names; null for any other field. */
export function fieldOptions(f: FormField): (Words & { value: string })[] | null {
  const fixed = fixedField(f.key);
  if (fixed) return fixed.options?.map((value) => ({ value, ...OPTION_WORDS[f.key]![value]! })) ?? null;
  if (f.type === "yesno") return ["yes", "no"].map((value) => ({ value, ...YES_NO_WORDS[value]! }));
  return f.type === "choice" ? (f.options ?? []) : null;
}

export type Choice = { field: string; value: string; label: Words; option: Words };
/** What a condition may name: each option of each choice before a field, or before the end of a section. */
export function earlierChoices(d: FormDefinition, before: { key: string } | { section: string }): Choice[] {
  const out: Choice[] = [];
  for (const s of d.sections) {
    for (const f of s.fields) {
      if ("key" in before && f.key === before.key) return out;
      for (const { value, en, hi } of fieldOptions(f) ?? []) out.push({ field: f.key, value, label: f.label, option: { en, hi } });
    }
    if ("section" in before && s.id === before.section) break;
  }
  return out;
}

/** The first field whose condition does not point at an option of an earlier field, or null. */
function broken(d: FormDefinition): FormField | null {
  const seen = new Map<string, string[]>();
  for (const f of allFields(d)) {
    if (f.show_if && !seen.get(f.show_if.field)?.includes(f.show_if.value)) return f;
    seen.set(f.key, fieldOptions(f)?.map((o) => o.value) ?? []);
  }
  return null;
}

function words(input: Words, max: number, missing: EditCode): Words {
  const en = input.en.trim();
  const hi = input.hi.trim();
  if (!en || !hi) refuse(missing);
  if (en.length > max || hi.length > max) refuse("too_long");
  return { en, hi };
}

/** One value for each option typed. An option keeps its stored value while its English words stay: drafts hold that value. */
function withValues(typed: Words[], old: (Words & { value: string })[]): (Words & { value: string })[] {
  if (typed.length > LIMITS.options) refuse("too_many_options");
  const named = typed.map((o) => words(o, LIMITS.label, "bad_options"));
  if (!named.length || new Set(named.map((o) => o.en)).size !== named.length) refuse("bad_options");
  const kept = named.map((o) => old.find((x) => x.en === o.en)?.value);
  const taken = new Set(kept);
  return named.map((o, i) => {
    let value = kept[i];
    for (let n = 1; value === undefined; n++) {
      const next = n === 1 ? o.en : `${o.en.slice(0, LIMITS.label - 4)} ${n}`;
      if (!taken.has(next)) value = next;
    }
    taken.add(value);
    return { value, ...o };
  });
}

/** The stored field from what the boxes hold, in the key order of the definition. `old` is the field being changed. */
function build(key: string, input: FieldInput, old: FormField | null): FormField {
  const own = !fixedField(key);
  const help = input.help && (input.help.en.trim() || input.help.hi.trim()) ? words(input.help, LIMITS.help, "missing_help") : undefined;
  const type = own ? (input.type ?? refuse("bad_type")) : undefined;
  if (type && !OWN_TYPES.includes(type)) refuse("bad_type");
  if (key === "apaar_id" && input.required) refuse("apaar_required");
  return {
    key,
    required: input.required,
    ...(type ? { type } : {}),
    label: words(input.label, LIMITS.label, "missing_label"),
    ...(help ? { help } : {}),
    ...(type === "choice" ? { options: withValues(input.options ?? [], old?.options ?? []) } : {}),
    ...(input.show_if ? { show_if: { field: input.show_if.field, value: input.show_if.value } } : {}),
  };
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
/** A new id or key no other one has. `random` answers in [0, 1). */
function newId(prefix: string, taken: string[], random: () => number): string {
  for (;;) {
    const id = prefix + Array.from({ length: 8 }, () => ALPHABET[Math.floor(random() * ALPHABET.length)]).join("");
    if (!taken.includes(id)) return id;
  }
}

function move<T>(list: T[], at: number, by: -1 | 1): void {
  const to = at + by;
  if (to < 0 || to >= list.length) return;
  [list[at], list[to]] = [list[to]!, list[at]!];
}

function apply(d: FormDefinition, edit: FormEdit, random: () => number): void {
  const sectionAt = (id: string): number => {
    const at = d.sections.findIndex((s) => s.id === id);
    return at < 0 ? refuse("not_found") : at;
  };
  const sectionOf = (key: string) => {
    for (const s of d.sections) {
      const at = s.fields.findIndex((f) => f.key === key);
      if (at >= 0) return { fields: s.fields, at };
    }
    return refuse("not_found");
  };
  const room = (section: FormDefinition["sections"][number], more: number): void => {
    if (section.fields.length + more > LIMITS.sectionFields) refuse("too_many_fields");
    if (allFields(d).length + more > LIMITS.fields) refuse("form_full");
  };

  switch (edit.do) {
    case "add_section":
      if (d.sections.length >= LIMITS.sections) refuse("too_many_sections");
      d.sections.push({ id: newId("s_", d.sections.map((s) => s.id), random), title: words(edit.title, LIMITS.label, "missing_title"), fields: [] });
      return;
    case "rename_section":
      d.sections[sectionAt(edit.id)]!.title = words(edit.title, LIMITS.label, "missing_title");
      return;
    case "move_section":
      move(d.sections, sectionAt(edit.id), edit.by);
      return;
    case "remove_section":
      d.sections.splice(sectionAt(edit.id), 1);
      return;
    case "add_fields": {
      const section = d.sections[sectionAt(edit.section)]!;
      if (!edit.keys.length) refuse("no_fields");
      if (edit.keys.some((k) => !fixedField(k))) refuse("unknown_field");
      const asked = new Set(allFields(d).map((f) => f.key));
      if (edit.keys.some((k) => asked.has(k))) refuse("duplicate_field");
      // In the list's order, whatever order they were ticked in.
      const added = FIXED_FIELDS.filter((f) => edit.keys.includes(f.key)).map(({ key }): FormField => {
        const { label, help } = FIELD_WORDS[key]!;
        return { key, required: false, label: { ...label }, ...(help ? { help: { ...help } } : {}) };
      });
      room(section, added.length);
      section.fields.push(...added);
      return;
    }
    case "add_own": {
      const section = d.sections[sectionAt(edit.section)]!;
      room(section, 1);
      const field = build(newId("q_", allFields(d).map((f) => f.key), random), edit.field, null);
      section.fields.push(field);
      return;
    }
    case "change_field": {
      const { fields, at } = sectionOf(edit.key);
      fields[at] = build(edit.key, edit.field, fields[at]!);
      return;
    }
    case "move_field": {
      const { fields, at } = sectionOf(edit.key);
      move(fields, at, edit.by);
      return;
    }
    case "remove_field": {
      const { fields, at } = sectionOf(edit.key);
      fields.splice(at, 1);
      return;
    }
  }
}

export function applyFormEdit(definition: FormDefinition, edit: FormEdit, random: () => number): EditResult {
  const next = structuredClone(definition);
  try {
    apply(next, edit, random);
    const bad = broken(next);
    if (bad) {
      // The field being written has a condition that does not hold; any other one means this edit took away what it needs.
      const own = edit.do === "change_field" ? bad.key === edit.key : edit.do === "add_own" && !allFields(definition).some((f) => f.key === bad.key);
      refuse(own ? "bad_condition" : "in_use");
    }
  } catch (e) {
    if (e instanceof Refused) return { ok: false, code: e.code };
    throw e;
  }
  return { ok: true, definition: next };
}

/** "English | Hindi" per line, as the options box holds them. Null when a line is not in that form. */
export function parseOptionLines(text: string): Words[] | null {
  const out: Words[] = [];
  for (const line of text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    const [en, hi, ...rest] = line.split("|").map((p) => p.trim());
    if (!en || !hi || rest.length > 0) return null;
    out.push({ en, hi });
  }
  return out;
}

/** The same lines, to put back in the box. */
export const optionLines = (options: Words[]): string => options.map((o) => `${o.en} | ${o.hi}`).join("\n");
