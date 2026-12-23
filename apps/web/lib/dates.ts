import type { Lang } from "./messages";

// Dates on the staff screens are India time, whatever the server's clock says, in the person's language.
const TZ = "Asia/Kolkata";
const locale = (lang: Lang): string => (lang === "hi" ? "hi-IN" : "en-IN");

const fmt = (iso: string | Date, lang: Lang, o: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat(locale(lang), { timeZone: TZ, ...o }).format(typeof iso === "string" ? new Date(iso) : iso);

/** Fri 18 Dec */
export const fmtDay = (iso: string | Date, lang: Lang): string => fmt(iso, lang, { weekday: "short", day: "numeric", month: "short" });
/** 18 Dec: for a margin, which is too narrow on a phone for the weekday as well. */
export const fmtDM = (iso: string | Date, lang: Lang): string => fmt(iso, lang, { day: "numeric", month: "short" });
/** 18 Dec 2026 */
export const fmtDate = (iso: string | Date, lang: Lang): string => fmt(iso, lang, { day: "numeric", month: "short", year: "numeric" });
/** 18 December 2026 */
export const fmtLong = (iso: string | Date, lang: Lang): string => fmt(iso, lang, { day: "numeric", month: "long", year: "numeric" });
/** 10:40 am */
export const fmtTime = (iso: string | Date, lang: Lang): string => fmt(iso, lang, { hour: "numeric", minute: "2-digit", hour12: true });
/** Mon, Tue ... */
export const fmtWeekday = (iso: string | Date, lang: Lang): string => fmt(iso, lang, { weekday: "short" });

const UNITS: Record<Lang, { min: string; h: string; d: string; late: string; in: string }> = {
  en: { min: "min", h: "h", d: "d", late: "late", in: "in" },
  hi: { min: "मिनट", h: "घंटे", d: "दिन", late: "देर", in: "में" },
};

/** How far a time is from now: "17 h late", "40 min late", or "in 3 h" for one still to come. */
export function lateText(iso: string, now: Date, lang: Lang): string {
  const diff = new Date(iso).getTime() - now.getTime();
  const m = Math.max(1, Math.round(Math.abs(diff) / 60_000));
  const u = UNITS[lang];
  const amount = m < 60 ? `${m} ${u.min}` : m < 48 * 60 ? `${Math.round(m / 60)} ${u.h}` : `${Math.round(m / 1440)} ${u.d}`;
  if (diff < 0) return lang === "hi" ? `${amount} ${u.late}` : `${amount} ${u.late}`;
  return lang === "hi" ? `${amount} ${u.in}` : `${u.in} ${amount}`;
}

/** The value of a datetime-local field for an instant, in India time. */
export function toInputValue(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 16);
}

/** A datetime-local value typed in India time, as an ISO instant. Null when it is not a date and time. */
export function fromInputValue(v: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return null;
  const t = Date.parse(`${v}:00+05:30`);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}
