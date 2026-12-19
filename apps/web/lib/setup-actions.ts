import { ApiError } from "@newage/core/auth";
import { parseFeeLines, parseRequirementLines, parseScholarshipLines, parseSubjectLines, type Parsed } from "@newage/core/enquiry-client";

// What the Setup forms (Programmes and Intakes) may ask for. Every field is checked here, with the same parsers the page
// uses to show the text back, and the database checks again. A refusal is a short code in the address; the page turns the code
// into a sentence, so no text from the request ever lands on the page.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const LEVELS = ["UG", "PG", "PhD", "Diploma"];

// What was typed when the form was refused, kept in a short sealed cookie so a long form is not lost over one wrong line.
export const SETUP_COOKIE = "na_setup";

export type SetupAction = { fn: "save_programme" | "save_intake"; p: Record<string, unknown>; edit: string };
export type SetupRefusal = { error: string; line?: number; edit: string };

const field = (form: FormData, k: string, max = 4000): string => String(form.get(k) ?? "").trim().slice(0, max);

function lines<T>(code: string, r: Parsed<T>): { value: T } | { error: string; line?: number } {
  if (r.ok) return { value: r.value };
  const n = /line (\d+)/.exec(r.error)?.[1];
  return { error: code, ...(n ? { line: Number(n) } : {}) };
}

export function parseSetupForm(form: FormData): SetupAction | SetupRefusal {
  const kind = field(form, "kind", 12);
  const id = field(form, "id", 40);
  const edit = id === "" ? "new" : id;
  if (id !== "" && !UUID.test(id)) return { error: "bad_input", edit: "new" };
  const idPart = id === "" ? {} : { id };

  if (kind === "intake") {
    const year = field(form, "academic_year", 20);
    const opens = field(form, "opens_on", 10);
    const closes = field(form, "closes_on", 10);
    if (year === "" || (opens && !DATE.test(opens)) || (closes && !DATE.test(closes))) return { error: "bad_input", edit: `intake-${edit}` };
    if (opens && closes && opens > closes) return { error: "dates", edit: `intake-${edit}` };
    return { fn: "save_intake", p: { ...idPart, academic_year: year, opens_on: opens, closes_on: closes }, edit: `intake-${edit}` };
  }
  if (kind !== "programme") return { error: "bad_input", edit: "new" };

  const name = field(form, "name", 200);
  const level = field(form, "level", 10);
  const months = field(form, "duration_months", 4);
  if (name === "" || !LEVELS.includes(level) || (months !== "" && !/^\d{1,3}$/.test(months))) return { error: "bad_input", edit };
  const fees = lines("fees", parseFeeLines(field(form, "fees")));
  if ("error" in fees) return { ...fees, edit };
  const scholarships = lines("scholarships", parseScholarshipLines(field(form, "scholarships")));
  if ("error" in scholarships) return { ...scholarships, edit };
  const requirements = lines("requirements", parseRequirementLines(field(form, "requirements")));
  if ("error" in requirements) return { ...requirements, edit };
  const subjects = lines("subjects", parseSubjectLines(field(form, "subjects")));
  if ("error" in subjects) return { ...subjects, edit };

  const qEn = field(form, "qualification_en", 200);
  const qHi = field(form, "qualification_hi", 200);
  const pct = field(form, "min_percent", 6);
  const anyRule = qEn !== "" || qHi !== "" || pct !== "" || subjects.value.length > 0;
  const pctNum = Number(pct);
  if (anyRule && (qEn === "" || qHi === "" || pct === "" || !Number.isFinite(pctNum) || pctNum < 0 || pctNum > 100)) return { error: "eligibility", edit };

  const bEn = field(form, "entrance_basis", 300);
  const bHi = field(form, "entrance_basis_hi", 300);
  if ((bEn === "") !== (bHi === "")) return { error: "entrance", edit };

  const sEn = field(form, "summary_en");
  const sHi = field(form, "summary_hi");
  return {
    fn: "save_programme",
    edit,
    p: {
      ...idPart, name, name_hi: field(form, "name_hi", 200), slug: field(form, "slug", 63), level, duration_months: months,
      summary: sEn === "" && sHi === "" ? {} : { en: sEn, hi: sHi },
      fees: fees.value, scholarships: scholarships.value, requirements: requirements.value,
      eligibility_rule: anyRule ? { qualification: { en: qEn, hi: qHi }, min_percent: pctNum, subjects: subjects.value } : {},
      entrance_basis: bEn, entrance_basis_hi: bHi, prospectus_file: field(form, "prospectus_file", 90), listed: form.get("listed") === "on",
    },
  };
}

/** What a refusal from the database becomes: a short code. */
export function setupErrorCode(e: unknown): string {
  if (!(e instanceof ApiError)) return "failed";
  if (e.code === "42501") return "forbidden";
  if (e.code === "23505") return "duplicate";
  if (e.code === "23514") return "check";
  if (e.code === "22P02" || e.code === "22007" || e.code === "22008") return "bad_input";
  return "failed";
}
