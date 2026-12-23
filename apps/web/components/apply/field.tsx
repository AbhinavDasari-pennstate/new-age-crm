import { FIELD_WORDS, OPTION_WORDS, YES_NO_WORDS, type FieldType } from "@newage/core/forms";
import type { ReactNode } from "react";
import { at, fieldError } from "../../lib/apply-copy";
import type { SaveValue, SubjectRow } from "../../lib/apply-saver";
import type { AppField } from "../../lib/apply-view";
import { fmtDate } from "../../lib/dates";
import type { Lang } from "../../lib/messages";
import { readText } from "../../lib/portal-copy";
import { SelectField } from "../../lib/select-field";
import { TextareaField } from "../../lib/textarea-field";
import { Icon } from "../ui/icon";
import { Input } from "../ui/input";

// One field of the application form. It is drawn on the server and posts without JavaScript; the autosave component
// (autosave.tsx) reads it through `data-field` and writes its messages into `data-msg`.

/** The college's own words for a choice where it gave them; the default words for a fixed field's options. */
export function optionsOf(field: AppField, lang: Lang): { value: string; label: string }[] {
  const fixed = OPTION_WORDS[field.key];
  if (field.type === "yesno") return ["yes", "no"].map((value) => ({ value, label: YES_NO_WORDS[value]![lang] }));
  return field.options.map((o) => ({ value: o.value, label: (lang === "hi" ? o.hi : o.en) ?? fixed?.[o.value]?.[lang] ?? o.value }));
}

export const labelOf = (field: AppField, lang: Lang): string => field.label?.[lang] ?? FIELD_WORDS[field.key]?.label[lang] ?? field.key;

/** A stored value as words, for the pages that only read it back. */
export function inWords(field: AppField, value: SaveValue | undefined, lang: Lang): string[] {
  if (value === undefined || value.length === 0) return [];
  if (Array.isArray(value)) return value.map((r) => `${readText(r.name, lang)}${r.marks ? `: ${r.marks}${r.out_of ? ` / ${r.out_of}` : ""}` : ""}`);
  if (field.type === "choice" || field.type === "yesno") return [optionsOf(field, lang).find((o) => o.value === value)?.label ?? value];
  if (field.type === "date") return [fmtDate(value, lang)];
  if (field.type === "phone") return [value.replace(/^\+91(\d{5})(\d{5})$/, "+91 $1 $2")];
  return [readText(value, lang)];
}

const INPUT: Partial<Record<FieldType, { type?: string; inputMode?: "decimal" | "numeric" | "tel" | "email"; maxLength?: number; autoComplete?: string }>> = {
  number: { inputMode: "decimal", maxLength: 20 },
  percent: { inputMode: "decimal", maxLength: 7 },
  amount: { inputMode: "decimal", maxLength: 20 },
  year: { inputMode: "numeric", maxLength: 4 },
  date: { type: "date" },
  phone: { type: "tel", inputMode: "tel", maxLength: 20, autoComplete: "tel" },
  email: { type: "email", inputMode: "email", maxLength: 254, autoComplete: "email" },
  apaar: { inputMode: "numeric", maxLength: 30 },
  state: { maxLength: 100, autoComplete: "address-level1" },
};

const EMPTY: SubjectRow = { name: "", marks: "", out_of: "" };
const box = "h-[var(--na-control)] w-full min-w-0 rounded-na border border-edge bg-paper px-2 text-field text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--na-focus)]";
const columns = "grid grid-cols-[minmax(0,1fr)_3.5rem_3.5rem] gap-2";

function Subjects({ field, lang, rows, hint, disabled }: { field: AppField; lang: Lang; rows: SubjectRow[]; hint: ReactNode; disabled: boolean }) {
  const shown = Math.min(12, Math.max(5, rows.length));
  const all = Array.from({ length: 12 }, (_, i) => rows[i] ?? EMPTY);
  const line = (r: SubjectRow, i: number) => (
    <div key={i} className={`${columns} mb-2`}>
      <input className={box} name={`a.${field.key}.name`} defaultValue={r.name} maxLength={100} autoComplete="off" aria-label={at(lang, "subjectN", { n: i + 1 })} />
      <input className={box} name={`a.${field.key}.marks`} defaultValue={r.marks} maxLength={20} inputMode="decimal" autoComplete="off" aria-label={at(lang, "marksN", { n: i + 1 })} />
      <input className={box} name={`a.${field.key}.out_of`} defaultValue={r.out_of} maxLength={20} inputMode="decimal" autoComplete="off" aria-label={at(lang, "outOfN", { n: i + 1 })} />
    </div>
  );
  return (
    <fieldset disabled={disabled}>
      <legend className="mb-1.5 block text-lead font-semibold">{labelOf(field, lang)}</legend>
      <div aria-hidden="true" className={`${columns} mb-1 text-small text-mut`}>
        <span>{at(lang, "subject")}</span>
        <span>{at(lang, "marks")}</span>
        <span>{at(lang, "outOf")}</span>
      </div>
      {all.slice(0, shown).map(line)}
      {shown < 12 ? (
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 font-semibold text-pri">
            {at(lang, "addSubject")}
            <Icon name="chevron" className="transition-transform group-open:rotate-90 motion-reduce:transition-none" />
          </summary>
          {all.slice(shown).map((r, i) => line(r, shown + i))}
        </details>
      ) : null}
      {hint}
    </fieldset>
  );
}

export type FieldProps = {
  field: AppField;
  lang: Lang;
  value: SaveValue | undefined;
  /** The code of why the last post did not save it. */
  bad?: string | undefined;
  took?: boolean;
  unreadable?: boolean;
  /** Hidden until a field on this page holds one of these values; null when it is shown whatever is typed here. */
  when: AppField["show_if"] | null;
  hidden: boolean;
};

export function Field({ field, lang, value, bad, took, unreadable, when, hidden }: FieldProps) {
  if (field.locked) {
    const words = inWords(field, value, lang);
    return (
      <div id={`f-${field.key}`} className="mb-4">
        <p className="text-lead font-semibold">{labelOf(field, lang)}</p>
        <p className="text-lead whitespace-pre-line break-words">{words.length > 0 ? words.join("\n") : at(lang, "notAnswered")}</p>
        <p className="mt-1 text-small text-mut">{at(lang, "lockedNote")}</p>
      </div>
    );
  }
  const label = labelOf(field, lang);
  const message = bad ? fieldError(lang, bad, field.type) : took ? at(lang, "took") : unreadable ? at(lang, "unreadable") : "";
  const hint = (
    <>
      <span data-msg className="block font-semibold text-hot empty:hidden">
        {message}
      </span>
      {field.help?.[lang] ? <span className="block whitespace-pre-line">{field.help[lang]}</span> : null}
      {field.required ? null : <span className="block">{at(lang, "optional")}</span>}
    </>
  );
  const name = `a.${field.key}`;
  const text = typeof value === "string" ? value : "";
  // A hidden field is disabled, so it is neither sent nor counted by the browser.
  const common = { name, disabled: hidden, "aria-invalid": bad ? true : undefined };
  const control =
    field.type === "subjects" ? (
      <Subjects field={field} lang={lang} rows={Array.isArray(value) ? value : []} disabled={hidden} hint={<p className="mt-1 text-small text-mut">{hint}</p>} />
    ) : field.type === "choice" || field.type === "yesno" ? (
      <SelectField label={label} hint={hint} defaultValue={text} {...common}>
        <option value="">{at(lang, "choose")}</option>
        {optionsOf(field, lang).map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </SelectField>
    ) : field.type === "long_text" ? (
      <TextareaField label={label} hint={hint} defaultValue={text} maxLength={4000} rows={5} {...common} />
    ) : (
      <Input label={label} hint={hint} defaultValue={text} maxLength={500} autoComplete={field.key === "legal_name" ? "name" : "off"} {...INPUT[field.type]} {...common} />
    );
  return (
    <div id={`f-${field.key}`} data-field={field.key} data-type={field.type} data-when={when ? JSON.stringify(when) : undefined} hidden={hidden} className="mb-4 [&_[aria-invalid=true]]:border-hot">
      {control}
    </div>
  );
}
