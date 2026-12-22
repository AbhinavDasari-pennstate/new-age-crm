import { detectAadhaar, redactAadhaar } from "@newage/core/aadhaar";
import { normaliseEmail, normalisePhone } from "@newage/core/auth";
import { FIXED_FIELDS, type FieldType } from "@newage/core/forms";
import type { SaveValue, SubjectRow } from "./apply-saver";

// What the web tier does to a value before it reaches the database: it normalises it, says what is wrong with it before the
// database would, and keeps Aadhaar numbers out. The database holds the same rules for what it can read; for an encrypted
// value this is the only check there is.

export type ValueCode = "bad_value" | "too_long" | "aadhaar" | "subject_name" | "too_many";
export type Checked = { ok: true; value: SaveValue; redacted?: boolean } | { ok: false; code: ValueCode };

const fixed = new Map(FIXED_FIELDS.map((f) => [f.key, f]));
export const isSealed = (key: string): boolean => fixed.get(key)?.sealed ?? false;

const ok = (value: SaveValue): Checked => ({ ok: true, value });
const no = (code: ValueCode): Checked => ({ ok: false, code });

const NUMBER = /^\d{1,10}(\.\d{1,4})?$/;
const MAX: Partial<Record<FieldType, number>> = { text: 500, long_text: 4000, state: 100, email: 254, apaar: 30 };

/** A whole Aadhaar number with a right check digit, however it is spaced. */
const hasNumber = (text: string): boolean => detectAadhaar(text).some((h) => h.kind === "valid") || detectAadhaar(text.replace(/[\s\-.]/g, "")).some((h) => h.kind === "valid");

function subjects(raw: unknown): Checked {
  if (!Array.isArray(raw)) return no("bad_value");
  const rows: SubjectRow[] = [];
  let redacted = false;
  for (const r of raw as Record<string, unknown>[]) {
    if (typeof r?.name !== "string" || typeof r.marks !== "string" || typeof r.out_of !== "string") return no("bad_value");
    const name = redactAadhaar(r.name.trim());
    const [marks, outOf] = [r.marks.trim(), r.out_of.trim()];
    if (name.text === "" && marks === "" && outOf === "") continue;
    if (hasNumber(marks) || hasNumber(outOf)) return no("aadhaar");
    if (name.text === "") return no("subject_name");
    if (name.text.length > 100) return no("too_long");
    if ((marks !== "" && !NUMBER.test(marks)) || (outOf !== "" && !NUMBER.test(outOf))) return no("bad_value");
    redacted ||= name.count > 0;
    rows.push({ name: name.text, marks, out_of: outOf });
  }
  if (rows.length > 12) return no("too_many");
  return { ok: true, value: rows, ...(redacted ? { redacted } : {}) };
}

/** `key` decides the type: a fixed field from the fixed list, anything else as a college's own question, plain text. */
export function checkValue(key: string, raw: unknown, now: Date): Checked {
  const field = fixed.get(key);
  const type: FieldType = field?.type ?? "long_text";
  if (type === "subjects") return subjects(raw);
  if (typeof raw !== "string") return no("bad_value");
  // A browser posts a line break as two characters and counts it as one in maxlength.
  const value = raw.replace(/\r\n?/g, "\n").trim();
  if (value === "") return ok("");

  if (field?.sealed) {
    if (hasNumber(value)) return no("aadhaar");
  } else if (type === "text" || type === "long_text" || type === "state") {
    const r = redactAadhaar(value);
    if (r.text.length > MAX[type]!) return no("too_long");
    return r.count > 0 ? { ok: true, value: r.text, redacted: true } : ok(r.text);
  } else if (hasNumber(value)) return no("aadhaar");

  switch (type) {
    case "phone": {
      const phone = normalisePhone(value);
      return phone ? ok(phone) : no("bad_value");
    }
    case "email": {
      const email = normaliseEmail(value);
      return email && email.length <= MAX.email! ? ok(email) : no("bad_value");
    }
    case "amount":
    case "number": {
      const n = value.replace(/[\s,\u20B9]/g, "");
      return NUMBER.test(n) ? ok(n) : no("bad_value");
    }
    case "percent": {
      const n = value.replace(/[\s%]/g, "");
      return /^\d{1,3}(\.\d{1,2})?$/.test(n) && Number(n) <= 100 ? ok(n) : no("bad_value");
    }
    case "year":
      return /^\d{4}$/.test(value) && Number(value) >= 1950 && Number(value) <= now.getUTCFullYear() + 1 ? ok(value) : no("bad_value");
    case "date":
      return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value) ? ok(value) : no("bad_value");
    case "choice":
    case "yesno":
      return !field?.options || field.options.includes(value) ? ok(value) : no("bad_value");
    default:
      return value.length <= (MAX[type] ?? 500) ? ok(value) : no("too_long");
  }
}
