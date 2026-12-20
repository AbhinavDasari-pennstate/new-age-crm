import { checkRows, type CheckCounts, type CheckDeps, type ImportReason, type KeptRow, type RowError } from "./check";
import { csvLine } from "./report";
import { guessMapping, mappingProblem, type Mapping, type MappingProblem } from "./mapping";
import { readSheet, type SheetError } from "./sheet";
import type { ImportStore } from "./store";

// The life of an uploaded file (blueprint 7.10):
//   upload   the file is stored under the run's id, after a quick read to be sure it is a sheet
//   check    the dry run: the sheet is read in memory, the adult rows are written to a second file with their contact already
//            protected, and the original file is deleted in the same step. From here no minor's row exists anywhere.
//   import   the kept rows go to the database one by one through its create function; the second file is deleted when the
//            import ends, whether it went well or not.
// Row numbers and reason codes are all that is ever reported.

export const importKeys = (runId: string): { source: string; kept: string } => ({ source: `imports/${runId}/source`, kept: `imports/${runId}/kept.json` });

export type Uploaded = { headers: string[]; rows: number; mapping: Mapping };

export async function uploadSource(store: ImportStore, runId: string, bytes: Uint8Array): Promise<Uploaded | { error: SheetError }> {
  const sheet = readSheet(bytes);
  if ("error" in sheet) return sheet;
  await store.put(importKeys(runId).source, bytes);
  return { headers: sheet.headers, rows: sheet.rows.length, mapping: guessMapping(sheet.headers) };
}

/** The header row of a stored upload, for the mapping screen. */
export async function sourceHeaders(store: ImportStore, runId: string): Promise<{ headers: string[]; mapping: Mapping } | { error: SheetError | "file_gone" }> {
  const bytes = await store.get(importKeys(runId).source);
  if (!bytes) return { error: "file_gone" };
  const sheet = readSheet(bytes);
  return "error" in sheet ? sheet : { headers: sheet.headers, mapping: guessMapping(sheet.headers) };
}

export type Checked = { counts: CheckCounts; errors: RowError[] };

export async function checkImport(store: ImportStore, runId: string, mapping: Mapping, source: string, deps: CheckDeps): Promise<Checked | { error: MappingProblem | SheetError | "file_gone" }> {
  const problem = mappingProblem(mapping);
  if (problem) return { error: problem };
  const keys = importKeys(runId);
  const bytes = await store.get(keys.source);
  if (!bytes) return { error: "file_gone" };
  const sheet = readSheet(bytes);
  if ("error" in sheet) return sheet;
  const result = await checkRows(sheet.rows, mapping, source, deps);
  // The adult rows first, then the original goes. If the first write fails the original is still there to try again.
  await store.put(keys.kept, new TextEncoder().encode(JSON.stringify(result.kept)));
  await store.delete(keys.source);
  return { counts: result.counts, errors: result.errors };
}

export type CreateResult = { created: true; id: string } | { created: false; code: string };
export type Finished = { created: number; dropped_dob: number; without_consent: number; errors: RowError[] };

export async function finishImport(store: ImportStore, runId: string, create: (args: Record<string, unknown>) => Promise<CreateResult>, opts: { concurrency?: number } = {}): Promise<Finished | { error: "file_gone" }> {
  const keys = importKeys(runId);
  try {
    const bytes = await store.get(keys.kept);
    if (!bytes) return { error: "file_gone" };
    const rows = JSON.parse(new TextDecoder().decode(bytes)) as KeptRow[];
    const out: Finished = { created: 0, dropped_dob: 0, without_consent: 0, errors: [] };
    let next = 0;
    const worker = async (): Promise<void> => {
      for (let r = rows[next++]; r !== undefined; r = rows[next++]) {
        let reason: ImportReason | null = "create_failed";
        try {
          const res = await create(r.args);
          if (res.created) {
            out.created++;
            if (!r.consent) out.without_consent++;
            reason = null;
          } else if (res.code === "minor") {
            // The database decides age again, and said no: the same drop as at the gate.
            out.dropped_dob++;
            reason = "no_adult_dob";
          }
        } catch {
          // reason stays create_failed; the row number is all that is kept of it
        }
        if (reason !== null) out.errors.push({ row: r.row, reason });
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(opts.concurrency ?? 8, 32)) }, worker));
    out.errors.sort((a, b) => a.row - b.row);
    return out;
  } finally {
    await store.delete(keys.kept);
    await store.delete(keys.source);
  }
}

/** Remove whatever an abandoned or failed run left. */
export async function purgeImports(store: ImportStore, runIds: string[]): Promise<void> {
  for (const id of runIds) {
    const k = importKeys(id);
    await store.delete(k.source);
    await store.delete(k.kept);
  }
}

// ---- the error file --------------------------------------------------------------------------------------------------------

export const REASON_LABELS: Record<ImportReason, string> = {
  no_adult_dob: "No adult date of birth",
  name_missing: "Name missing",
  contact_missing: "No phone or email",
  phone_invalid: "Phone number not valid",
  email_invalid: "Email not valid",
  duplicate_in_file: "Same person twice in the file",
  already_a_lead: "Already a lead",
  create_failed: "Could not be saved",
  has_aadhaar: "Aadhaar number in the row",
};

/** The file staff download: the row number as the spreadsheet shows it, and why. No name, no number, no date. */
export function errorReportCsv(errors: RowError[], labels: Record<ImportReason, string> = REASON_LABELS, head: [string, string] = ["Row", "Reason"]): string {
  return [csvLine(head), ...errors.map((e) => csvLine([String(e.row), labels[e.reason] ?? e.reason]))].join("\r\n") + "\r\n";
}
