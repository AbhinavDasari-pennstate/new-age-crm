// Age at the first request for personal data (blueprint 7.0 step 1). The check runs in the browser, and again on the server,
// and again in the database (app.is_adult). All three use one rule: adult when the date of birth is on or before the same
// day 18 years earlier; 29 February counts as 28 February in a year without one; no date, or one in the future, is not an adult.

/** YYYY-MM-DD. */
export type IsoDate = string;

const isLeap = (y: number): boolean => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysIn = (y: number, m: number): number => [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1] as number;
const pad = (n: number, w: number): string => String(n).padStart(w, "0");

export const isoToday = (d: Date = new Date()): IsoDate => `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1, 2)}-${pad(d.getUTCDate(), 2)}`;

/** Three typed numbers to an ISO date, or null when they are blank, not a real calendar date, before 1900 or after today. */
export function parseDob(day: string, month: string, year: string, today: Date = new Date()): IsoDate | null {
  if (![day, month, year].every((s) => /^\d+$/.test(s.trim()))) return null;
  const d = Number(day);
  const m = Number(month);
  const y = Number(year);
  if (year.trim().length !== 4 || y < 1900 || m < 1 || m > 12 || d < 1 || d > daysIn(y, m)) return null;
  const iso = `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}`;
  return iso <= isoToday(today) ? iso : null;
}

/** Is someone born on `dob` an adult on the day `on`? */
export function isAdultOn(dob: IsoDate, on: IsoDate): boolean {
  const y = Number(on.slice(0, 4)) - 18;
  const m = Number(on.slice(5, 7));
  const d = Math.min(Number(on.slice(8, 10)), daysIn(y, m));
  return dob <= `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}`;
}
