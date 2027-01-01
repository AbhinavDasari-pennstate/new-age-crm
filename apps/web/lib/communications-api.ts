import type { SessionData } from "@newage/core/auth";
import { kfill, ktext, type CommsKey } from "./communications-copy";
import { fmtCount } from "./count";
import { text, whyNotSent } from "./leads-copy";
import type { Lang } from "./messages";
import { rangeFor } from "./overview-api";
import { api } from "./session-server";

// api.communications (20270101220000_communications.sql): counts per channel for a range of India days and the equal range before it.
// A figure the product does not measure is null, never zero. A refusal comes back as { granted: false, code }.
export type Channel = "whatsapp" | "sms" | "email";
export type ChannelFigures = { sent: number; delivered: number; read: number | null; failed: number; replied: number | null; opt_outs: number; template_refused: number | null };
export type ReplyTime = { answered: number; waiting: number; median_minutes: number | null };
export type Failure = { code: string; n: number };
export type CommsData = {
  granted: true;
  now: string;
  range: { from: string; to: string; days: number };
  channels: { channel: Channel; current: ChannelFigures; previous: ChannelFigures; top_failures: Failure[] }[];
  reply_time: { current: ReplyTime; previous: ReplyTime };
};
export const communications = (s: SessionData, from: string, to: string) => api<CommsData | { granted: false; code: string }>(s, "communications", { p_from: from, p_to: to });

export const PRESETS = [1, 7, 30, 90] as const;
export type Preset = (typeof PRESETS)[number];
export type Range = { preset: Preset | null; from: string; to: string; bad: boolean };

const realDate = (v: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toJSON()?.slice(0, 10) === v;

/** The links (?days=) or two dates of one's own (?from=&to=). The order and length of the two dates are the database's to refuse. */
export function parseRange(q: { days?: string; from?: string; to?: string }, now: Date): Range {
  const preset = PRESETS.find((d) => String(d) === q.days) ?? 30;
  if (!q.from && !q.to) return { preset, ...rangeFor(preset, now), bad: false };
  const from = q.from ?? "";
  const to = q.to ?? "";
  // A wrong date keeps the usual period for the question that tells us whether this person may see figures at all.
  if (!realDate(from) || !realDate(to)) return { preset: null, ...rangeFor(30, now), bad: true };
  return { preset: null, from, to, bad: false };
}

/** A whole-number percentage, or null with nothing to share. Only all of it reads 100, and only none of it reads 0. */
export function percent(part: number, whole: number): number | null {
  if (whole <= 0) return null;
  if (part <= 0) return 0;
  return part >= whole ? 100 : Math.min(99, Math.max(1, Math.round((100 * part) / whole)));
}

/** True when nothing was sent, delivered, answered or opted out in the period, and nobody wrote in on WhatsApp. */
export const isEmpty = (d: CommsData): boolean =>
  d.channels.every(({ current: c }) => !c.sent && !c.failed && !c.replied && !c.opt_outs) && !d.reply_time.current.answered && !d.reply_time.current.waiting;

// The codes of the send loop that the lead's page has no words of its own for.
const OWN: Record<string, CommsKey> = { lease_expired: "whyLease", send_error: "whySendError" };

/**
 * The reasons in words, codes that share words added together. The database names only the most frequent codes, so what it left out, and any
 * code with no words of its own (never shown as itself), is one last line: the lines always add up to the channel's Failed figure.
 */
export function failureLines(lang: Lang, failures: Failure[], failed: number): { words: string; n: number }[] {
  const by = new Map<string, number>();
  for (const f of failures) {
    const own = Object.hasOwn(OWN, f.code) ? OWN[f.code] : undefined;
    if (!own && whyNotSent(f.code) === "whyOther") continue;
    const said = own ? ktext(lang, own) : text(lang, whyNotSent(f.code));
    // The words of the lead's page sit inside a sentence there; here they start a line.
    const words = said.charAt(0).toUpperCase() + said.slice(1);
    by.set(words, (by.get(words) ?? 0) + f.n);
  }
  const lines = [...by].map(([words, n]) => ({ words, n })).sort((a, b) => b.n - a.n);
  const rest = failed - lines.reduce((sum, l) => sum + l.n, 0);
  if (rest > 0) lines.push({ words: ktext(lang, "whyRest"), n: rest });
  return lines;
}

export function minutesText(lang: Lang, minutes: number): string {
  if (minutes < 1) return ktext(lang, "underMinute");
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  const said = kfill(ktext(lang, h === 0 ? "mins" : m === 0 ? "hours" : "hoursMins"), { h: fmtCount(h), m });
  // Hindi: one hour is singular.
  return h === 1 ? said.replace("घंटे", "घंटा") : said;
}
