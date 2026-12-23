import { allFields, fieldOptions, fieldType, parseOptionLines, type FieldInput, type FormDefinition, type FormEdit, type FormField, type OwnType, type Words } from "@newage/core/forms";
import { fmtDate } from "./dates";
import { ftext, typeName } from "./forms-copy";
import { fill } from "./leads-copy";
import type { Lang } from "./messages";

// What the form builder's pages and their one post handler share: the shapes of the staff functions, and how the builder's
// boxes become one change to a form (applyFormEdit, @newage/core/forms).

export type FormListRow = {
  programme_id: string; name: Words; level: string; listed: boolean;
  draft: { revision: number; updated_at: string } | null; published: { version: number; published_at: string } | null;
};
export type FormList = { granted: boolean; code: string; programmes?: FormListRow[] };
export type ApplicationForm = {
  granted: boolean; code: string; definition: FormDefinition; revision: number; source: "draft" | "published" | "empty";
  published_version: number | null; published_at: string | null;
};

/** Where a programme's form stands. `draft` says a draft is saved; `published` is the newest published version. */
export function formStatus(lang: Lang, draft: boolean, published: { version: number; at: string } | null): string {
  if (!published) return ftext(lang, draft ? "stDraft" : "stNone");
  return draft ? fill(ftext(lang, "stChanged"), { n: published.version }) : fill(ftext(lang, "stPublished"), { n: published.version, date: fmtDate(published.at, lang) });
}

/** A condition as a sentence: "When Quota is NRI" for the select, "shown when ..." under a question. A label that is itself a question is quoted. */
export const conditionWords = (lang: Lang, key: "when" | "shownWhen", label: Words, option: Words): string =>
  fill(ftext(lang, key), { label: /[?।]$/.test(label[lang]) ? `“${label[lang]}”` : label[lang], option: option[lang] });

/** The one plain line under a question. */
export function fieldLine(lang: Lang, f: FormField, form: FormDefinition): string {
  const source = f.show_if && allFields(form).find((x) => x.key === f.show_if!.field);
  const option = source && fieldOptions(source)?.find((o) => o.value === f.show_if!.value);
  return [typeName(lang, fieldType(f)), f.required ? ftext(lang, "mustAnswer") : null, source && option ? conditionWords(lang, "shownWhen", source.label, option) : null].filter(Boolean).join(", ");
}

/** As app.application_options counts it: opened on or before today (India), not closed before it. No opening date is closed. */
export const intakeOpen = (intakes: { opens_on: string | null; closes_on: string | null }[], today: string): boolean =>
  intakes.some((i) => i.opens_on !== null && i.opens_on <= today && (i.closes_on === null || i.closes_on >= today));

// What was typed when a box was refused, kept in a short sealed cookie (as Setup does) for that box alone.
export const FORM_COOKIE = "na_form";
export type Typed = { programme: string; edit: string; values: Record<string, string>; picked: string[] };

/** The box of the page a change was made in (its ?edit= value), so a refusal opens it again; null for a button with no box. */
export function boxOf(intent: string, get: (k: string) => string): string | null {
  if (intent === "add_section") return "new";
  if (intent === "rename_section") return `section-${get("section")}`;
  if (intent === "add_fields") return `add-${get("section")}`;
  if (intent === "add_own") return `own-${get("section")}`;
  return intent === "change_field" ? `field-${get("key")}` : null;
}

type Posted = { get: (k: string) => string; all: (k: string) => string[] };

/** The boxes of one field. A refusal is a code: a line of options not in the right form, or a condition that is not one. */
function fieldInput(p: Posted, type: string): FieldInput | "bad_options" | "bad_condition" {
  const show = p.get("show_if");
  const colon = show.indexOf(":");
  if (show && colon < 1) return "bad_condition";
  const options = type === "choice" ? parseOptionLines(p.get("options")) : [];
  if (!options) return "bad_options";
  const lines = (k: string) => p.get(k).replace(/\r\n/g, "\n");
  return {
    label: { en: p.get("label_en"), hi: p.get("label_hi") },
    help: { en: lines("help_en"), hi: lines("help_hi") },
    required: p.get("required") === "1",
    show_if: show ? { field: show.slice(0, colon), value: show.slice(colon + 1) } : null,
    ...(type ? { type: type as OwnType } : {}),
    options,
  };
}

const INTENTS = ["add_section", "rename_section", "section_up", "section_down", "section_remove", "add_fields", "add_own", "change_field", "field_up", "field_down", "field_remove"] as const;
export type Intent = (typeof INTENTS)[number];
export const isIntent = (v: string): v is Intent => (INTENTS as readonly string[]).includes(v);

/**
 * The change a post asks for, or a code. `published` says the form has a published version: the type of the college's own
 * question is then fixed (the database keeps no record of which questions that version had beside a draft).
 */
export function builderEdit(intent: Intent, p: Posted, form: FormDefinition, published: boolean): FormEdit | "bad_options" | "bad_condition" {
  const title = { en: p.get("title_en"), hi: p.get("title_hi") };
  const section = p.get("section");
  const key = p.get("key");
  switch (intent) {
    case "add_section": return { do: "add_section", title };
    case "rename_section": return { do: "rename_section", id: section, title };
    case "section_up": return { do: "move_section", id: section, by: -1 };
    case "section_down": return { do: "move_section", id: section, by: 1 };
    case "section_remove": return { do: "remove_section", id: section };
    case "add_fields": return { do: "add_fields", section, keys: p.all("field") };
    case "field_up": return { do: "move_field", key, by: -1 };
    case "field_down": return { do: "move_field", key, by: 1 };
    case "field_remove": return { do: "remove_field", key };
    case "add_own":
    case "change_field": {
      const old = intent === "change_field" ? allFields(form).find((f) => f.key === key) : undefined;
      const field = fieldInput(p, (published && old?.type) || p.get("type"));
      if (typeof field === "string") return field;
      return intent === "add_own" ? { do: "add_own", section, field } : { do: "change_field", key, field };
    }
  }
}

/** Where on the page a change that was saved can be seen: the field or the section it touched. */
export function anchorOf(edit: FormEdit, before: FormDefinition, after: FormDefinition): string {
  switch (edit.do) {
    case "add_section": return `s-${after.sections.at(-1)!.id}`;
    case "rename_section":
    case "move_section": return `s-${edit.id}`;
    case "add_fields":
    case "add_own": return `s-${edit.section}`;
    case "change_field":
    case "move_field": return `f-${edit.key}`;
    case "remove_field": return `s-${before.sections.find((s) => s.fields.some((f) => f.key === edit.key))!.id}`;
    case "remove_section": return "";
  }
}
