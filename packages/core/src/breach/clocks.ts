// What the Breach Register shows for the five clocks the database computes from noticed_at (api.get_breach). The numbers live in the database
// (the college's 2 hours from the signed agreement, CERT-In's 6, the Board's 72); the Board's first intimation and the notice to the people affected have
// no number in the Rules ("without delay"), so they are shown as time elapsed and never as a deadline invented for them.
export const CLOCK_ORDER = ["college", "cert_in", "board_initial", "board_report", "principals"] as const;
export type ClockTo = (typeof CLOCK_ORDER)[number];
export type ClockState = "sent_on_time" | "sent_late" | "sent" | "open" | "overdue" | "open_no_deadline";
export type ClockRule = "contract" | "cert_in_6h" | "board_72h" | "without_delay";
export type Clock = {
  to: ClockTo;
  rule: ClockRule;
  due_at: string | null;
  sent_at: string | null;
  state: ClockState;
  minutes_to_send: number | null;
  elapsed_minutes: number;
};

/** "1 h 5 min", "45 min", "3 d 2 h" (Hindi: "1 घंटा 5 मिनट", "3 दिन 2 घंटे"): the length of a span of minutes, in the two largest units that apply.
 * `oblique` is for a Hindi span before a postposition such as बाद ("1 घंटे बाद"), where one hour is घंटे too. */
export function formatElapsed(minutes: number, lang: "en" | "hi" = "en", oblique = false): string {
  const m = Math.max(0, Math.floor(minutes));
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const r = m % 60;
  const [D, H, M] = lang === "hi" ? ["दिन", h === 1 && !oblique ? "घंटा" : "घंटे", "मिनट"] : ["d", "h", "min"];
  if (d > 0) return h > 0 ? `${d} ${D} ${h} ${H}` : `${d} ${D}`;
  if (h > 0) return r > 0 ? `${h} ${H} ${r} ${M}` : `${h} ${H}`;
  return `${r} ${M}`;
}

/** Minutes left to a deadline, negative once it has passed; null for a clock with no deadline or one already met. */
export function minutesLeft(c: Clock, now: Date): number | null {
  if (!c.due_at || c.sent_at) return null;
  return Math.floor((Date.parse(c.due_at) - now.getTime()) / 60000);
}

const byDeadline = (a: Clock, b: Clock) => Date.parse(a.due_at as string) - Date.parse(b.due_at as string);

/** Unmet deadlines, oldest first, with minutes past due. */
export function overdueClocks(clocks: Clock[], now: Date): { clock: Clock; minutes: number }[] {
  return clocks.filter((c) => c.state === "overdue").sort(byDeadline)
    .map((clock) => ({ clock, minutes: Math.max(0, -(minutesLeft(clock, now) ?? 0)) }));
}

/**
 * The nearest thing that needs doing on an incident: the first clock past its time (minutes past), else the open one with a deadline due soonest
 * (minutes left). Null when every clock with a deadline is met.
 */
export function nextClock(clocks: Clock[], now: Date): { clock: Clock; overdue: boolean; minutes: number } | null {
  const late = overdueClocks(clocks, now)[0];
  if (late) return { ...late, overdue: true };
  const open = clocks.filter((c) => c.state === "open" && c.due_at).sort(byDeadline)[0];
  return open ? { clock: open, overdue: false, minutes: Math.max(0, minutesLeft(open, now) ?? 0) } : null;
}

/** The duties the Rules give no number for ("without delay") that are not done yet. */
export const owedWithoutDelay = (clocks: Clock[]): Clock[] => clocks.filter((c) => c.state === "open_no_deadline");
