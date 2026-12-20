import { containsAadhaar } from "../aadhaar";
import { normaliseEmail, normalisePhone, type ContactInput, type ProtectedContact } from "../crypto/contact";
import { createLeadArgs } from "../leads/leads";
import { adultDob } from "./dob";
import type { Mapping } from "./mapping";

// The dry run (blueprint 7.10). Each row passes the date of birth gate first, before anything else of it is read: a row with no
// adult date of birth is counted by its row number and dropped on the spot, so a minor's name, number and date never reach the
// encryption step, the kept file, the report or a log. What is kept is only the adult rows, with their contact already
// encrypted, indexed and masked (the arguments the database function will be given), so the plain phone and email do not wait
// in storage either.

/** The reasons a row is left out, as the error file and the database know them (the database refuses any other word). */
export const IMPORT_REASONS = ["no_adult_dob", "name_missing", "contact_missing", "phone_invalid", "email_invalid", "duplicate_in_file", "already_a_lead", "create_failed", "has_aadhaar"] as const;
export type ImportReason = (typeof IMPORT_REASONS)[number];

export type RowError = { row: number; reason: ImportReason };

export type CheckCounts = { rows: number; to_create: number; dropped_dob: number; duplicates: number; errors: number; without_consent: number };

/** A row cleared to be written. `row` is the number the spreadsheet shows beside it; `args` are the arguments of api.create_lead. */
export type KeptRow = { row: number; consent: boolean; args: Record<string, unknown> };

/** What the person who ran the import says about consent: none (ignore any column), the sheet's own column, or signed forms for every row. */
export type ConsentBasis = "none" | "column" | "signed";

export type CheckDeps = {
  today: Date;
  /** Default: the sheet's own consent column. */
  basis?: ConsentBasis;
  programmes: { id: string; name: string }[];
  protect: (leadId: string, c: ContactInput) => Promise<ProtectedContact>;
  newId: () => string;
  /** Of these blind indexes, the ones that already belong to a lead. */
  known: (b: { phone: string[]; email: string[] }) => Promise<{ phone: string[]; email: string[] }>;
};

export type CheckResult = { kept: KeptRow[]; errors: RowError[]; counts: CheckCounts };

const YES = new Set(["yes", "y", "1", "true", "signed", "agreed", "consented"]);
const clean = (row: string[], i: number | undefined): string => (i === undefined ? "" : (row[i] ?? "").trim());
const key = (s: string): string => s.toLowerCase().replace(/\s+/g, " ").trim();

export async function checkRows(rows: string[][], m: Mapping, source: string, d: CheckDeps): Promise<CheckResult> {
  const errors: RowError[] = [];
  const kept: (KeptRow & { phone: string | null; email: string | null })[] = [];
  const programmeId = new Map(d.programmes.map((p) => [key(p.name), p.id]));
  const seenPhone = new Set<string>();
  const seenEmail = new Set<string>();
  let counted = 0;
  let dropped = 0;
  let duplicates = 0;
  let failed = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] as string[];
    const no = i + 2; // the sheet's header is row 1
    if (row.length === 0 || (row.length === 1 && (row[0] ?? "").trim() === "")) continue;
    counted++;

    // The gate. Nothing else of the row is read until it passes.
    const dob = adultDob(m.dob === undefined ? undefined : row[m.dob], d.today);
    if (!dob.adult) {
      dropped++;
      errors.push({ row: no, reason: "no_adult_dob" });
      continue;
    }

    const fail = (reason: ImportReason): void => {
      failed++;
      errors.push({ row: no, reason });
    };

    let first = clean(row, m.first_name);
    let last = clean(row, m.last_name);
    const full = clean(row, m.full_name);
    if (first === "" && full !== "") {
      const at = full.lastIndexOf(" ");
      first = at < 0 ? full : full.slice(0, at).trim();
      last = at < 0 ? last : full.slice(at + 1).trim();
    }
    if (first === "") {
      fail("name_missing");
      continue;
    }
    // An Aadhaar number is never kept, in any field (blueprint C-4): the row is left out whole, and the report says only that it held one.
    if ([first, last, full, clean(row, m.state), clean(row, m.city)].some(containsAadhaar)) {
      fail("has_aadhaar");
      continue;
    }
    const phone = clean(row, m.phone);
    const email = clean(row, m.email);
    if (phone === "" && email === "") {
      fail("contact_missing");
      continue;
    }
    if (phone !== "" && normalisePhone(phone) === null) {
      fail("phone_invalid");
      continue;
    }
    if (email !== "" && normaliseEmail(email) === null) {
      fail("email_invalid");
      continue;
    }

    const id = d.newId();
    const protectedContact = await d.protect(id, { phone: phone || null, email: email || null });
    const pb = protectedContact.leads.phone_bidx;
    const eb = protectedContact.leads.email_bidx;
    if ((pb !== null && seenPhone.has(pb)) || (eb !== null && seenEmail.has(eb))) {
      duplicates++;
      errors.push({ row: no, reason: "duplicate_in_file" });
      continue;
    }
    if (pb !== null) seenPhone.add(pb);
    if (eb !== null) seenEmail.add(eb);

    const wanted = clean(row, m.programme)
      .split(/[,;/|]/)
      .map((p) => programmeId.get(key(p)))
      .filter((p): p is string => p !== undefined);
    const basis = d.basis ?? "column";
    const consent = basis === "signed" || (basis === "column" && m.consent !== undefined && YES.has(clean(row, m.consent).toLowerCase()));
    kept.push({
      row: no,
      consent,
      phone: pb,
      email: eb,
      args: createLeadArgs(
        { id, firstName: first, lastName: last || null, dob: dob.iso, state: clean(row, m.state) || null, city: clean(row, m.city) || null, programmeIds: [...new Set(wanted)], source, assignNow: true },
        protectedContact,
      ),
    });
  }

  // Who is already a lead: the database answers for the blind indexes only, never for a value.
  const known = await d.known({ phone: kept.flatMap((k) => (k.phone ? [k.phone] : [])), email: kept.flatMap((k) => (k.email ? [k.email] : [])) });
  const knownPhone = new Set(known.phone);
  const knownEmail = new Set(known.email);
  const fresh = kept.filter((k) => {
    if ((k.phone !== null && knownPhone.has(k.phone)) || (k.email !== null && knownEmail.has(k.email))) {
      duplicates++;
      errors.push({ row: k.row, reason: "already_a_lead" });
      return false;
    }
    return true;
  });

  return {
    kept: fresh.map(({ row, consent, args }) => ({ row, consent, args })),
    errors: errors.sort((a, b) => a.row - b.row),
    counts: { rows: counted, to_create: fresh.length, dropped_dob: dropped, duplicates, errors: failed, without_consent: fresh.filter((k) => !k.consent).length },
  };
}
