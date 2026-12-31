// What the public pages read (api.public_programmes, public_intakes, public_notice) and what Setup writes. English and
// Hindi sit side by side in the data; a page picks one with pick().

import { DOCUMENT_TYPES, type DocumentType } from "../documents/types";

export type Lang = "en" | "hi";
export const LANGS: readonly Lang[] = ["en", "hi"];
export type Bilingual = { en: string; hi: string };
export type FeePer = "year" | "semester" | "once";
export type Fee = { label: Bilingual; amount_inr: number; per: FeePer };
export type Scholarship = { name: Bilingual; detail: Bilingual };
/** A document a programme asks for, from the one list kept in Setup, Documents: of everyone, only where it applies, or of NRI and foreign applicants. */
export const ASKED_OF = ["all", "if_applies", "nri_foreign"] as const;
export type AskedDocument = { type: DocumentType; for: (typeof ASKED_OF)[number] };
export type EligibilityRule = { qualification: Bilingual; min_percent: number; subjects: { name: Bilingual; min_percent: number }[] };

export type Programme = {
  id: string;
  slug: string;
  name: Bilingual;
  level: string;
  duration_months: number | null;
  summary: Bilingual;
  fees: Fee[];
  scholarships: Scholarship[];
  documents: AskedDocument[];
  /** Null when the college has published no rule: the page says to ask. */
  eligibility: EligibilityRule | null;
  /** How admission is decided, in both languages, or null when the college has not said. */
  entrance_basis: Bilingual | null;
  prospectus_file: string | null;
};
export type Intake = { academic_year: string; opens_on: string | null; closes_on: string | null };

export const pick = (b: Bilingual, lang: Lang): string => b[lang];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, what: string): string => {
  if (typeof v !== "string") throw new Error(`catalogue: ${what} must be text`);
  return v;
};
const num = (v: unknown, what: string): number => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`catalogue: ${what} must be a number`);
  return v;
};
const bi = (v: unknown, what: string): Bilingual => {
  if (!isObj(v)) throw new Error(`catalogue: ${what} must have English and Hindi`);
  return { en: str(v.en, `${what}.en`), hi: str(v.hi, `${what}.hi`) };
};
const arr = (v: unknown, what: string): unknown[] => {
  if (!Array.isArray(v)) throw new Error(`catalogue: ${what} must be a list`);
  return v;
};

function eligibility(v: unknown): EligibilityRule | null {
  if (!isObj(v) || Object.keys(v).length === 0) return null;
  return {
    qualification: bi(v.qualification, "eligibility.qualification"),
    min_percent: num(v.min_percent, "eligibility.min_percent"),
    subjects: arr(v.subjects ?? [], "eligibility.subjects").map((s, i) => {
      if (!isObj(s)) throw new Error("catalogue: a subject must be an object");
      return { name: bi(s.name, `eligibility.subjects[${i}].name`), min_percent: num(s.min_percent, `eligibility.subjects[${i}].min_percent`) };
    }),
  };
}

/** The rows of api.public_programmes, checked. A shape the code does not expect is an error, not a page with holes. */
export function parseProgrammes(json: unknown): Programme[] {
  return arr(json, "programmes").map((p) => {
    if (!isObj(p)) throw new Error("catalogue: a programme must be an object");
    const summary = isObj(p.summary) && Object.keys(p.summary).length > 0 ? bi(p.summary, "summary") : { en: "", hi: "" };
    return {
      id: str(p.id, "id"),
      slug: str(p.slug, "slug"),
      name: bi(p.name, "name"),
      level: str(p.level, "level"),
      duration_months: p.duration_months === null || p.duration_months === undefined ? null : num(p.duration_months, "duration_months"),
      summary,
      fees: arr(p.fees ?? [], "fees").map((f, i) => {
        if (!isObj(f)) throw new Error("catalogue: a fee must be an object");
        const per = str(f.per, `fees[${i}].per`);
        if (per !== "year" && per !== "semester" && per !== "once") throw new Error("catalogue: unknown fee period");
        return { label: bi(f.label, `fees[${i}].label`), amount_inr: num(f.amount_inr, `fees[${i}].amount_inr`), per };
      }),
      scholarships: arr(p.scholarships ?? [], "scholarships").map((s, i) => {
        if (!isObj(s)) throw new Error("catalogue: a scholarship must be an object");
        return { name: bi(s.name, `scholarships[${i}].name`), detail: bi(s.detail, `scholarships[${i}].detail`) };
      }),
      documents: arr(p.documents ?? [], "documents").map((d, i) => {
        const type = isObj(d) ? DOCUMENT_TYPES.find((t) => t === d.type) : undefined;
        const asked = isObj(d) ? ASKED_OF.find((w) => w === d.for) : undefined;
        if (!type || !asked) throw new Error(`catalogue: documents[${i}] is not a document this code knows`);
        return { type, for: asked };
      }),
      eligibility: eligibility(p.eligibility),
      entrance_basis: typeof p.entrance_basis === "string" && typeof p.entrance_basis_hi === "string" ? { en: p.entrance_basis, hi: p.entrance_basis_hi } : null,
      prospectus_file: typeof p.prospectus_file === "string" ? p.prospectus_file : null,
    };
  });
}

export function parseIntakes(json: unknown): Intake[] {
  return arr(json, "intakes").map((i) => {
    if (!isObj(i)) throw new Error("catalogue: an intake must be an object");
    return {
      academic_year: str(i.academic_year, "academic_year"),
      opens_on: typeof i.opens_on === "string" ? i.opens_on : null,
      closes_on: typeof i.closes_on === "string" ? i.closes_on : null,
    };
  });
}

/** Rupees in the Indian grouping: 4,50,000. */
export const formatInr = (amount: number, lang: Lang): string => `\u20B9${amount.toLocaleString(lang === "hi" ? "hi-IN" : "en-IN")}`;

const PER: Record<FeePer, Bilingual> = { year: { en: "a year", hi: "प्रति वर्ष" }, semester: { en: "a semester", hi: "प्रति सेमेस्टर" }, once: { en: "one time", hi: "एक बार" } };
export const feePerLabel = (per: FeePer, lang: Lang): string => PER[per][lang];

const MONTHS: Bilingual[] = [
  ["January", "जनवरी"], ["February", "फ़रवरी"], ["March", "मार्च"], ["April", "अप्रैल"], ["May", "मई"], ["June", "जून"],
  ["July", "जुलाई"], ["August", "अगस्त"], ["September", "सितंबर"], ["October", "अक्टूबर"], ["November", "नवंबर"], ["December", "दिसंबर"],
].map(([en, hi]) => ({ en: en as string, hi: hi as string }));
/** 10 January 2027, from an ISO date; a date the code cannot read comes back as given. */
export function formatDate(iso: string, lang: Lang): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return m && month ? `${Number(m[3])} ${month[lang]} ${m[1]}` : iso;
}

const SHORT_HI = ["जन", "फ़र", "मार्च", "अप्रै", "मई", "जून", "जुल", "अग", "सित", "अक्टू", "नव", "दिस"];
/** 10 Jan, for the narrow margin on a phone, where "December" does not fit. */
export function formatDateShort(iso: string, lang: Lang): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  if (!m || !month) return iso;
  return `${Number(m[3])} ${lang === "en" ? month.en.slice(0, 3) : (SHORT_HI[Number(m[2]) - 1] ?? month.hi)}`;
}

// ---- Setup input -------------------------------------------------------------------------------------------------------
// The Setup form takes one line per item, parts separated by a vertical bar. These turn the lines into the JSON the
// database checks. An error names the line, so the person fixing it can find it.

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

function lines(text: string): string[] {
  return text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== "");
}
function parts(line: string, n: number, n2 = n): string[] | null {
  const p = line.split("|").map((s) => s.trim());
  return p.length >= n && p.length <= n2 && p.every((s) => s !== "") ? p : null;
}

/** label in English | label in Hindi | amount in rupees | year, semester or once */
export function parseFeeLines(text: string): Parsed<Fee[]> {
  const out: Fee[] = [];
  for (const [i, line] of lines(text).entries()) {
    const p = parts(line, 4);
    const amount = p ? Number((p[2] as string).replace(/,/g, "")) : NaN;
    const per = p?.[3];
    if (!p || !Number.isFinite(amount) || amount < 0 || (per !== "year" && per !== "semester" && per !== "once")) {
      return { ok: false, error: `Fee line ${i + 1}: write "English label | Hindi label | amount | year, semester or once"` };
    }
    out.push({ label: { en: p[0] as string, hi: p[1] as string }, amount_inr: amount, per });
  }
  return { ok: true, value: out };
}

/** name in English | name in Hindi | detail in English | detail in Hindi */
export function parseScholarshipLines(text: string): Parsed<Scholarship[]> {
  const out: Scholarship[] = [];
  for (const [i, line] of lines(text).entries()) {
    const p = parts(line, 4);
    if (!p) return { ok: false, error: `Scholarship line ${i + 1}: write "name in English | name in Hindi | detail in English | detail in Hindi"` };
    out.push({ name: { en: p[0] as string, hi: p[1] as string }, detail: { en: p[2] as string, hi: p[3] as string } });
  }
  return { ok: true, value: out };
}

/** subject in English | subject in Hindi | minimum percent */
export function parseSubjectLines(text: string): Parsed<{ name: Bilingual; min_percent: number }[]> {
  const out: { name: Bilingual; min_percent: number }[] = [];
  for (const [i, line] of lines(text).entries()) {
    const p = parts(line, 3);
    const pct = p ? Number(p[2]) : NaN;
    if (!p || !Number.isFinite(pct) || pct < 0 || pct > 100) return { ok: false, error: `Subject line ${i + 1}: write "English | Hindi | minimum percent"` };
    out.push({ name: { en: p[0] as string, hi: p[1] as string }, min_percent: pct });
  }
  return { ok: true, value: out };
}

/** The same text back, for the edit form. */
export const feeLines = (fees: Fee[]): string => fees.map((f) => `${f.label.en} | ${f.label.hi} | ${f.amount_inr} | ${f.per}`).join("\n");
export const scholarshipLines = (s: Scholarship[]): string => s.map((x) => `${x.name.en} | ${x.name.hi} | ${x.detail.en} | ${x.detail.hi}`).join("\n");
export const subjectLines = (s: { name: Bilingual; min_percent: number }[]): string => s.map((x) => `${x.name.en} | ${x.name.hi} | ${x.min_percent}`).join("\n");
