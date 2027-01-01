import { createHash } from "node:crypto";
import { IMPORT_LIMITS, readSheet } from "../imports/sheet";

// The entrance score file (blueprint section 8 R2): its SHA-256 is checked before anything of it is read, then two columns are
// taken, the person's number and the score, and each row is matched with an applicant.

export const SCORE_LIMITS = { ...IMPORT_LIMITS, maxRows: 20_000 } as const;
/** The database keeps this many row errors. */
const MAX_ERRORS = 500;
const NUMBER_HEADINGS = ["rollnumber", "rollno", "applicationnumber", "applicationno", "registrationno"];
const SCORE_HEADINGS = ["score", "totalscore", "marks", "totalmarks", "ntascore"];

export type ScoreRow = { row: number; number: string; score: string };
export type ScoreReadCode =
  | "checksum_missing" | "checksum_bad" | "checksum" | "empty" | "unreadable" | "too_large" | "too_many_rows" | "not_csv" | "number_column" | "score_column";
export type ScoreFile = { heading: string; numberHeading: string; rows: ScoreRow[] };

export const checksumOf = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
/** Typed by a person: spaces and capitals are forgiven. */
const typedChecksum = (typed: string): string => typed.replace(/\s+/g, "").toLowerCase();
const isChecksum = (s: string): boolean => /^[0-9a-f]{64}$/.test(s);
export const sameChecksum = (typed: string, actual: string): boolean => isChecksum(typedChecksum(typed)) && typedChecksum(typed) === actual.toLowerCase();

const plain = (s: string): string => s.replace(/\s+/g, "").toLowerCase();

/** The one column that fits the typed heading, or with none typed a usual name. Two that fit are never chosen between. */
function column(headers: string[], typed: string, usual: string[]): number | null {
  const wanted = plain(typed) ? [plain(typed)] : usual;
  const found = headers.flatMap((h, i) => (wanted.includes(plain(h)) ? [i] : []));
  return found.length === 1 ? (found[0] as number) : null;
}

export function readScores(input: { bytes: Uint8Array; checksum: string; numberHeading: string; scoreHeading: string }): ScoreFile | { code: ScoreReadCode } {
  const { bytes } = input;
  const typed = typedChecksum(input.checksum);
  if (!typed) return { code: "checksum_missing" };
  if (!isChecksum(typed)) return { code: "checksum_bad" };
  if (typed !== checksumOf(bytes)) return { code: "checksum" };
  // A workbook is a zip file, which readSheet would read; scores come as CSV only.
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return { code: "not_csv" };
  const sheet = readSheet(bytes, SCORE_LIMITS);
  if ("error" in sheet) {
    const e = sheet.error;
    return { code: e === "empty" || e === "too_large" || e === "too_many_rows" ? e : "unreadable" };
  }
  const number = column(sheet.headers, input.numberHeading, NUMBER_HEADINGS);
  if (number === null) return { code: "number_column" };
  const score = column(sheet.headers, input.scoreHeading, SCORE_HEADINGS);
  if (score === null || score === number) return { code: "score_column" };
  const rows = sheet.rows.flatMap((cells, i) =>
    cells.every((c) => c.trim() === "") ? [] : [{ row: i + 2, number: (cells[number] ?? "").trim(), score: (cells[score] ?? "").trim() }],
  );
  return { heading: (sheet.headers[score] as string).slice(0, 120), numberHeading: sheet.headers[number] as string, rows };
}

// ---- matching ----------------------------------------------------------------------------------------------------------

export type ScoreCandidate = { application_id: string; lead_id: string; application_number: string; roll_enc: string | null };
export type ScoreReason = "not_found" | "no_score" | "twice" | "ambiguous";
export type ScoreMatch = {
  scores: { application_id: string; score: number }[];
  counts: Record<"rows" | "matched" | ScoreReason, number>;
  errors: { row: number; reason: ScoreReason }[];
};

/** 0 to 100000 with at most 8 decimals (an NTA percentile has 7), as app.entrance_scores keeps it. Anything else is no score: a score is never rounded. */
function scoreOf(text: string): number | null {
  if (!/^\d{1,6}(\.\d{1,8}0*)?$/.test(text)) return null;
  const n = Number(text);
  return n <= 100_000 ? n : null;
}

/**
 * A person is a profile (lead_id): found by an application number of theirs, else by the roll number they wrote. With one row,
 * their score goes on every application of theirs here. With more, a row by application number is that application's own score,
 * and a row by roll number goes on those not named. The same number on two rows counts for neither.
 */
export function matchScores(rows: ScoreRow[], candidates: (Pick<ScoreCandidate, "application_id" | "lead_id" | "application_number"> & { roll: string | null })[]): ScoreMatch {
  const byNumber = new Map<string, { lead: string; application: string }>();
  const byRoll = new Map<string, Set<string>>();
  const applications = new Map<string, string[]>();
  for (const c of candidates) {
    byNumber.set(plain(c.application_number), { lead: c.lead_id, application: c.application_id });
    const roll = plain(c.roll ?? "");
    if (roll) byRoll.set(roll, (byRoll.get(roll) ?? new Set()).add(c.lead_id));
    applications.set(c.lead_id, [...(applications.get(c.lead_id) ?? []), c.application_id]);
  }
  const found = rows.map((r) => {
    const number = plain(r.number);
    const named = byNumber.get(number);
    const leads = named ? [named.lead] : [...(byRoll.get(number) ?? [])];
    return {
      row: r.row, lead: leads.length === 1 ? (leads[0] as string) : null, why: leads.length > 1 ? ("ambiguous" as const) : ("not_found" as const),
      application: named?.application ?? null,
      /** What must not come twice: the application named, or the person's roll number. */
      key: named ? `application ${named.application}` : `roll ${number}`, score: scoreOf(r.score),
    };
  });
  const times = new Map<string, number>();
  const personRows = new Map<string, number>();
  const namedApplications = new Set<string>();
  for (const f of found) {
    if (!f.lead) continue;
    times.set(f.key, (times.get(f.key) ?? 0) + 1);
    personRows.set(f.lead, (personRows.get(f.lead) ?? 0) + 1);
    if (f.application) namedApplications.add(f.application);
  }

  const counts = { rows: rows.length, matched: 0, not_found: 0, no_score: 0, twice: 0, ambiguous: 0 };
  const scores: ScoreMatch["scores"] = [];
  const errors: ScoreMatch["errors"] = [];
  for (const f of found) {
    const reason: ScoreReason | null = !f.lead ? f.why : (times.get(f.key) as number) > 1 ? "twice" : f.score === null ? "no_score" : null;
    if (reason) {
      counts[reason]++;
      if (errors.length < MAX_ERRORS) errors.push({ row: f.row, reason });
      continue;
    }
    counts.matched++;
    const theirs = applications.get(f.lead as string) as string[];
    const to = personRows.get(f.lead as string) === 1 ? theirs : f.application ? [f.application] : theirs.filter((id) => !namedApplications.has(id));
    for (const application_id of to) scores.push({ application_id, score: f.score as number });
  }
  scores.sort((a, b) => (a.application_id < b.application_id ? -1 : a.application_id > b.application_id ? 1 : 0));
  return { scores, counts, errors };
}

// ---- the whole import --------------------------------------------------------------------------------------------------

export type ScorePort = {
  /** api.score_candidates, as the person. */
  candidates(): Promise<ScoreCandidate[]>;
  /** The roll number of a candidate whose roll_enc is set, opened. */
  open(candidate: ScoreCandidate): Promise<string | null>;
  /** api.svc_import_scores, with the service key. */
  save(args: Record<string, unknown>): Promise<{ status: string; import_id?: string; matched?: number }>;
};
export type ScoreImportInput = {
  actor: string; intakeId: string; programmeIds: string[]; label: string; bytes: Uint8Array; checksum: string; numberHeading: string; scoreHeading: string;
};
export type ScoreImportResult = {
  status: string; import_id?: string; matched?: number; heading?: string; counts?: ScoreMatch["counts"]; errors?: ScoreMatch["errors"];
};

export async function importScores(input: ScoreImportInput, port: ScorePort): Promise<ScoreImportResult> {
  const file = readScores(input);
  const args = (heading: string, rows: number, m: { scores: unknown[]; counts: object; errors: unknown[] }) => ({
    p_actor: input.actor, p_intake_id: input.intakeId, p_programme_ids: input.programmeIds, p_label: input.label,
    p_expected_sha256: typedChecksum(input.checksum), p_sha256: checksumOf(input.bytes), p_heading: heading, p_rows_total: rows,
    p_scores: m.scores, p_counts: m.counts, p_errors: m.errors,
  });
  if ("code" in file) {
    // The database keeps the refused try in the audit log and answers `checksum`. Nothing of the file goes with it.
    if (file.code === "checksum") return { status: (await port.save(args("", 0, { scores: [], counts: {}, errors: [] }))).status };
    return { status: file.code };
  }
  // ponytail: every roll number is opened, one at a time; open only those the file's numbers still need if 20,000 is too slow.
  const candidates = [];
  for (const c of await port.candidates()) candidates.push({ ...c, roll: c.roll_enc === null ? null : await port.open(c) });
  const match = matchScores(file.rows, candidates);
  const saved = await port.save(args(file.heading, file.rows.length, match));
  return { ...saved, matched: saved.matched ?? 0, heading: file.heading, counts: match.counts, errors: match.errors };
}
