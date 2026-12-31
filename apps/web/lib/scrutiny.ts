import { fromPgBytea } from "@newage/core/crypto";
import { contactCrypto } from "./leads-crypto";
import type { Lang } from "./messages";

// What the officer's pages read (api.scrutiny_queue, scrutiny_summary and scrutiny_application, migrations 20261224210100 and
// 210300) and what is worked out from it. Sealed values are opened here, on the server, for the one page answer being built.

export const REJECTION_CODES = ["cut_off", "unclear", "wrong_document", "wrong_person", "pages_missing", "out_of_date", "other"] as const;
export type RejectionCode = (typeof REJECTION_CODES)[number];
/** Why no message went: api.raise_deficiency answers one of these (app.send_block_reason), or "queued". */
export const MESSAGE_CODES = ["queued", "no_template", "template_unavailable", "lead_unavailable", "template_unregistered", "no_contact", "marketing_blocked", "minor_marketing", "withdrawn", "no_opt_in", "no_opt_in_for_number"] as const;

type Words = { en: string; hi: string };
export type Refused = { granted: false; code: string };
export type QueueRow = {
  id: string; application_number: string | null; first_name: string | null; last_name: string | null; programmes: { id: string; name: Words }[];
  academic_year: string; quota: string | null; status: string; since: string; state: "check" | "ask" | "finish" | "wait"; to_check: number; to_ask: number; minor: boolean;
};
export type Queue = Refused | { granted: true; code: "ok"; total: number; rows: QueueRow[] };
export type Summary = Refused | {
  granted: true; code: "ok"; in_queue: number; waiting: number; oldest_hours: number | null; oldest_id: string | null; verified_today: number; deficiencies_today: number; median_minutes: number | null;
  /** The caller's own programmes, by name, for the queue's filter. */
  programmes: { id: string; name: Words }[];
};

export type ScrutinyFile = {
  id: string; content_type: string; source: string; issuer: string | null; uploaded_at: string; verification_status: "pending" | "verified" | "rejected";
  rejection_code: RejectionCode | null; rejection_reason: string | null; decided_at: string | null; decided_by_name: string | null;
};
export type Deficiency = { reason_code: RejectionCode | "missing"; note: string | null; raised_at: string; message: "queued" | "sent" | "failed" | "none"; code: string | null };
export type Entry = { type: string; for: "all" | "nri_foreign" | "if_applies" | null; mandatory: boolean; document: ScrutinyFile | null; newer: "checking" | null; deficiency: Deficiency | null };
export type Typed = Record<string, unknown>;
export type Page = Refused | {
  granted: true; code: "ok"; typed: Typed | null; can_finish: boolean; documents: Entry[];
  header: {
    id: string; lead_id: string; application_number: string | null; first_name: string | null; last_name: string | null; date_of_birth: string | null;
    programmes: { id: string; name: Words }[]; academic_year: string; quota: string | null; status: string; minor: boolean;
  };
};

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Waiting for a decision: a clean file nobody has decided. */
const undecided = (d: Entry): boolean => d.document?.verification_status === "pending";

export const firstToCheck = (docs: Entry[]): string | null => docs.find(undecided)?.type ?? null;

/** The next undecided file after this one, going round to the start. Null when this is the only one. */
export function nextToCheck(docs: Entry[], current: string): string | null {
  const at = docs.findIndex((d) => d.type === current);
  return [...docs.slice(at + 1), ...docs.slice(0, Math.max(at, 0))].find(undecided)?.type ?? null;
}

/** What api.raise_deficiency would take and would not answer "nothing new" to: a request whose message never went is one. */
export function askable(d: Entry): boolean {
  if (d.newer || (d.document && d.document.verification_status !== "rejected")) return false;
  if (!d.deficiency || d.deficiency.message === "none" || d.deficiency.message === "failed") return true;
  return Boolean(d.document && (d.deficiency.reason_code !== d.document.rejection_code || d.deficiency.note !== d.document.rejection_reason));
}

/** Ticked when the form opens: what was rejected and what is missing and must be there. The optional ones are the officer's call. */
export const toTick = (d: Entry): boolean => d.mandatory || d.document?.verification_status === "rejected";

const UNIT: Record<Lang, { min: string; h: string; d: string }> = { en: { min: "min", h: "h", d: "d" }, hi: { min: "मिनट", h: "घंटे", d: "दिन" } };

export function spanText(minutes: number, lang: Lang): string {
  const u = UNIT[lang];
  return minutes < 60 ? `${minutes} ${u.min}` : minutes < 48 * 60 ? `${Math.round(minutes / 60)} ${u.h}` : `${Math.round(minutes / 1440)} ${u.d}`;
}

/** The passport number, for someone who is not the scrutiny officer. */
export const HIDDEN = "hidden";

// What the database calls each value it sends for a type, and the field of the form it came from (app.scrutiny_typed): the
// field is what a sealed value was sealed under, and what its label is.
const FIELDS: Record<string, Record<string, string>> = {
  class_10: { board: "class10_board", school: "class10_school", year: "class10_year", percentage: "class10_percentage", subjects: "class10_subjects" },
  class_12: { board: "class12_board", school: "class12_school", year: "class12_year", percentage: "class12_percentage", subjects: "class12_subjects" },
  cuet_scorecard: { test_name: "test_name", test_year: "test_year", test_roll_number: "test_roll_number", test_score: "test_score" },
  category_certificate: { category: "category", category_certificate_no: "category_certificate_no" },
  income_certificate: { family_income: "family_income" },
  pwd_certificate: { pwd_type: "pwd_type", pwd_percentage: "pwd_percentage" },
  transfer_certificate: { class12_school: "class12_school", class12_year: "class12_year" },
  migration: { class12_board: "class12_board" },
  passport: { nationality: "nationality", passport_no: "passport_no" },
  oci_card: { nationality: "nationality", passport_no: "passport_no" },
};

/** One row of "what the applicant wrote": the field, and its value in the clear, "hidden", "unreadable" or null for nothing. */
export type Written = { key: string; value: string | null };

type Subject = { name?: unknown; marks?: unknown; out_of?: unknown };
const subjects = (rows: Subject[]): string | null =>
  rows.map((r) => `${r.name ?? ""} ${r.marks ?? ""}${r.out_of == null ? "" : `/${r.out_of}`}`.trim()).join(", ") || null;

export async function openTyped(leadId: string, type: string, typed: Typed): Promise<Written[]> {
  return Promise.all(
    Object.entries(FIELDS[type] ?? {}).filter(([out]) => out in typed).map(async ([out, key]) => {
      const raw = typed[out];
      if (Array.isArray(raw)) return { key, value: subjects(raw as Subject[]) };
      if (typeof raw !== "string" && typeof raw !== "number") return { key, value: null };
      const value = String(raw);
      // A sealed value arrives as the text of a bytea.
      if (!value.startsWith("\\x")) return { key, value: value || null };
      try {
        const { env } = await contactCrypto();
        return { key, value: await env.decrypt(fromPgBytea(value), { field: `application.${key}`, subjectId: leadId }) };
      } catch {
        return { key, value: "unreadable" };
      }
    }),
  );
}
