import { parseCsv } from "./csv";
import { readXlsx } from "./xlsx";

// One reader for what staff upload: an .xlsx workbook or a CSV file, answered the same way, headers then rows. It never throws:
// a file it cannot use comes back as a code.

export const IMPORT_LIMITS = { maxBytes: 5 * 1024 * 1024, maxRows: 2000, maxCols: 60 } as const;

export type Sheet = { headers: string[]; rows: string[][] };
export type SheetError = "empty" | "unreadable" | "too_large" | "too_many_rows" | "too_many_columns" | "date_1904";

const blank = (row: string[]): boolean => row.every((c) => c.trim() === "");

/** A caller with a file of another size gives its own limits. */
export function readSheet(bytes: Uint8Array, limits: { maxBytes: number; maxRows: number; maxCols: number } = IMPORT_LIMITS): Sheet | { error: SheetError } {
  if (bytes.length === 0) return { error: "empty" };
  if (bytes.length > limits.maxBytes) return { error: "too_large" };
  const zipped = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  let all: string[][];
  try {
    all = zipped ? readXlsx(bytes) : parseCsv(new TextDecoder("utf-8").decode(bytes));
  } catch (e) {
    const why = e instanceof Error ? e.message : "";
    return { error: why.includes("too large") ? "too_large" : why.includes("1904") ? "date_1904" : "unreadable" };
  }
  while (all.length > 0 && blank(all[all.length - 1] as string[])) all.pop();
  const head = all[0];
  if (!head || blank(head) || all.length < 2) return { error: "empty" };
  if (head.length > limits.maxCols) return { error: "too_many_columns" };
  if (all.length - 1 > limits.maxRows) return { error: "too_many_rows" };
  return { headers: head.map((h) => h.trim()), rows: all.slice(1) };
}
