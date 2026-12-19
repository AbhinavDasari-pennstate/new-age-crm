// Which column of the sheet holds what. Staff confirm or change the guess before anything is checked.

export const IMPORT_FIELDS = ["first_name", "last_name", "full_name", "phone", "email", "dob", "state", "city", "programme", "consent"] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];
export type Mapping = Partial<Record<ImportField, number>>;

const GUESS: Record<ImportField, RegExp> = {
  first_name: /^(first|given)( name)?$/,
  last_name: /^(last|sur|family)( ?name)?$/,
  full_name: /^((full|student|candidate|applicant|lead) )?name$/,
  phone: /(phone|mobile|contact (no|number)|whatsapp|\bcell\b)/,
  email: /e ?mail/,
  dob: /(^dob$|^d o b$|date of birth|birth ?date|birthday)/,
  state: /^state$/,
  city: /^(city|town|district)$/,
  programme: /(course|programme|program|stream|interested in)/,
  consent: /(consent|opt ?in|permission|agree)/,
};

const norm = (h: string): string => h.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Each column goes to the first field it fits, and each field takes one column. */
export function guessMapping(headers: string[]): Mapping {
  const m: Mapping = {};
  headers.forEach((h, i) => {
    const n = norm(h);
    const field = IMPORT_FIELDS.find((f) => m[f] === undefined && GUESS[f].test(n));
    if (field) m[field] = i;
  });
  return m;
}

export type MappingProblem = "dob_required" | "name_required" | "contact_required";

/** The least a sheet needs: a date of birth to prove an adult, a name, and a phone or an email to reach them. */
export function mappingProblem(m: Mapping): MappingProblem | null {
  if (m.dob === undefined) return "dob_required";
  if (m.full_name === undefined && m.first_name === undefined) return "name_required";
  if (m.phone === undefined && m.email === undefined) return "contact_required";
  return null;
}

/** The mapping form: fields `col_<field>` hold a column number or nothing. A number outside the sheet, or a column already taken, is dropped. */
export function parseMapping(get: (key: string) => string, columns: number): Mapping {
  const m: Mapping = {};
  const taken = new Set<number>();
  for (const f of IMPORT_FIELDS) {
    const raw = get(`col_${f}`).trim();
    if (!/^\d{1,3}$/.test(raw)) continue;
    const i = Number(raw);
    if (i >= columns || taken.has(i)) continue;
    m[f] = i;
    taken.add(i);
  }
  return m;
}
