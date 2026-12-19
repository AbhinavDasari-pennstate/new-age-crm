import { isAdultOn } from "../leads/leads";

// The gate every imported row passes first (blueprint 7.10, audit H1). A cell proves an adult or it proves nothing: a minor, a
// blank, a date that does not exist and text that is not a date are the same answer, "no adult date of birth", and the caller
// drops the row. The answer for a minor carries no date, so nothing about them travels past this function.

export type DobResult = { adult: true; iso: string } | { adult: false };
const NO: DobResult = { adult: false };

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const pad = (n: number): string => String(n).padStart(2, "0");

function iso(y: number, m: number, d: number): string | null {
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** The date a spreadsheet day number stands for (days since 1899-12-30, the Excel calendar). Under 10000 (before 1927) it is not taken for a date: "2001" is a year, not a day number. */
function fromSerial(n: number): string | null {
  if (!Number.isFinite(n) || n < 10_000 || n > 80_000) return null;
  const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86_400_000);
  return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/** Every date a cell can mean, day first reading first. Only a numeric date with a day and a month both 12 or under has two. */
function readings(s: string): (string | null)[] {
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) return [iso(Number(m[1]), Number(m[2]), Number(m[3]))];
  // Day first, as written in India. A month over 12 is an error, never a guess that the day and month were swapped. But a sheet saved
  // month first (a US Excel CSV) writes 1 December 2009 as 12/1/2009: when both numbers are 12 or under the cell could be either, so
  // the caller keeps the row only if both readings are adults.
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m) {
    const [a, b, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const dayFirst = iso(y, b, a);
    return a <= 12 && b <= 12 && a !== b ? [dayFirst, iso(y, a, b)] : [dayFirst];
  }
  m = /^(\d{1,2})[ -]([A-Za-z]{3,9})[ ,.-]*(\d{4})$/.exec(s);
  if (m) {
    const month = MONTHS.indexOf((m[2] as string).slice(0, 3).toLowerCase()) + 1;
    return [month > 0 ? iso(Number(m[3]), month, Number(m[1])) : null];
  }
  m = /^(\d+)(\.\d+)?$/.exec(s);
  if (m) return [fromSerial(Number(s))];
  return [];
}

export function adultDob(raw: string | undefined, today: Date): DobResult {
  const s = (raw ?? "").trim();
  if (s === "") return NO;
  const all = readings(s);
  const day = all[0];
  if (day === null || day === undefined || !all.every((d) => d !== null && isAdultOn(d, today))) return NO;
  return { adult: true, iso: day };
}
