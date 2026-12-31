import { istDayStart } from "../leads/leads";

// Next best action (blueprint 7.1) and the My Day queue. The rules are plain tests on facts about a lead, in an order the
// college sets in Setup and versions; they are not a score, and no model is involved. The same tests are written again in SQL
// (api.my_day) for the queue's groups; supabase/tests/database/my_day.test.sql keeps both honest.

export const NBA_RULES = ["follow_up_overdue", "follow_up_today", "chase_fee", "remind_draft", "call_new", "quiet"] as const;
export type RuleCode = (typeof NBA_RULES)[number];

/** Why a counsellor turned a suggestion down: a fixed list, never free text, so it can be counted for rule tuning. */
export const DISMISS_REASONS = ["already_done", "wrong_time", "not_relevant", "asked_not_to_contact", "other"] as const;
export type DismissReason = (typeof DISMISS_REASONS)[number];

export type RuleParams = {
  /** call_new waits this many hours after the enquiry was verified. */
  call_after_hours: number;
  /** quiet fires after this many days with no contact; it is also the third group of the queue. */
  quiet_days: number;
  /** A dismissed suggestion stays quiet for the lead this many days. */
  dismiss_days: number;
  /** remind_draft fires after an unfinished application has not been touched for this many days. */
  remind_days: number;
};

export type RuleSet = { version: number; rules: { code: RuleCode; enabled: boolean }[]; params: RuleParams };

/** What applies until a college publishes its first version in Setup: version 0, the order of the list. */
export const DEFAULT_RULESET: RuleSet = {
  version: 0,
  rules: NBA_RULES.map((code) => ({ code, enabled: true })),
  params: { call_after_hours: 2, quiet_days: 3, dismiss_days: 3, remind_days: 3 },
};

const RANGE: Record<keyof RuleParams, [number, number]> = { call_after_hours: [1, 72], quiet_days: [1, 30], dismiss_days: [1, 30], remind_days: [1, 30] };

/** A rule set from a form or a stored row, or null. Every rule once, in an order; each setting a whole number in range. */
export function parseRuleSet(input: unknown): Pick<RuleSet, "rules" | "params"> | null {
  if (typeof input !== "object" || input === null) return null;
  const { rules, params } = input as { rules?: unknown; params?: unknown };
  if (!Array.isArray(rules) || rules.length !== NBA_RULES.length) return null;
  const seen = new Set<string>();
  const out: RuleSet["rules"] = [];
  for (const r of rules) {
    if (typeof r !== "object" || r === null) return null;
    const { code, enabled } = r as { code?: unknown; enabled?: unknown };
    if (typeof enabled !== "boolean" || typeof code !== "string" || !(NBA_RULES as readonly string[]).includes(code) || seen.has(code)) return null;
    seen.add(code);
    out.push({ code: code as RuleCode, enabled });
  }
  if (typeof params !== "object" || params === null) return null;
  const p: Partial<RuleParams> = {};
  for (const k of Object.keys(RANGE) as (keyof RuleParams)[]) {
    const v = (params as Record<string, unknown>)[k];
    const [lo, hi] = RANGE[k];
    if (typeof v !== "number" || !Number.isInteger(v) || v < lo || v > hi) return null;
    p[k] = v;
  }
  return { rules: out, params: p as RuleParams };
}

// ---- the facts and the suggestion --------------------------------------------------------------------------------------------

export type LeadFacts = {
  verifiedAt: string | null;
  createdAt: string;
  /** The last call, message or visit. Notes and system lines do not count as contact. */
  lastContactAt: string | null;
  /** The earliest open follow-up of the lead. */
  nextDueAt: string | null;
  /** When an unfinished application the person can still go on with was last touched. */
  draftSince?: string | null;
  /** When an unpaid admission fee of an open offer is due. */
  feeDueAt?: string | null;
};

export type Suggestion = { rule: RuleCode; version: number; hours?: number; days?: number };
export type DismissedRule = { rule: RuleCode; at: string };

const H = 3_600_000;
const D = 24 * H;
const ms = (iso: string): number => new Date(iso).getTime();

// A fee is chased when it is due by the end of tomorrow in India (or is already late); a draft after the set days of no change.
const feeDueSoon = (f: Pick<LeadFacts, "feeDueAt">, now: Date): boolean => !!f.feeDueAt && ms(f.feeDueAt) < istDayStart(now).getTime() + 2 * D;
const draftLeft = (f: Pick<LeadFacts, "draftSince">, now: Date, days: number): boolean => !!f.draftSince && now.getTime() - ms(f.draftSince) >= days * D;

/** The first enabled rule, in the version's order, that fits the lead and has not been turned down within the dismiss window. */
export function suggest(f: LeadFacts, set: RuleSet, now: Date, dismissed: DismissedRule[]): Suggestion | null {
  const t = now.getTime();
  const endOfDay = istDayStart(now).getTime() + D;
  const quiet = (r: RuleCode): boolean => dismissed.some((d) => d.rule === r && t - ms(d.at) < set.params.dismiss_days * D);
  for (const { code, enabled } of set.rules) {
    if (!enabled || quiet(code)) continue;
    const base = { rule: code, version: set.version };
    switch (code) {
      case "follow_up_overdue":
        if (f.nextDueAt !== null && ms(f.nextDueAt) < t) return base;
        break;
      case "follow_up_today":
        if (f.nextDueAt !== null && ms(f.nextDueAt) >= t && ms(f.nextDueAt) < endOfDay) return base;
        break;
      case "chase_fee":
        if (feeDueSoon(f, now)) return base;
        break;
      case "remind_draft":
        if (draftLeft(f, now, set.params.remind_days)) return { ...base, days: Math.floor((t - ms(f.draftSince as string)) / D) };
        break;
      case "call_new":
        if (f.verifiedAt !== null && f.lastContactAt === null && t - ms(f.verifiedAt) >= set.params.call_after_hours * H) return { ...base, hours: Math.floor((t - ms(f.verifiedAt)) / H) };
        break;
      case "quiet": {
        const since = ms(f.lastContactAt ?? f.createdAt);
        if (t - since >= set.params.quiet_days * D) return { ...base, days: Math.floor((t - since) / D) };
        break;
      }
    }
  }
  return null;
}

// ---- the queue ---------------------------------------------------------------------------------------------------------------

/** 1 overdue, 2 due today, 3 drafts and fees (either rule fits and is on), 4 no contact for quiet_days; null when the lead is not in today's queue. */
export function groupOf(f: Pick<LeadFacts, "nextDueAt" | "lastContactAt" | "createdAt" | "draftSince" | "feeDueAt">, now: Date, set: Pick<RuleSet, "rules" | "params">): 1 | 2 | 3 | 4 | null {
  const t = now.getTime();
  if (f.nextDueAt !== null) {
    if (ms(f.nextDueAt) < t) return 1;
    if (ms(f.nextDueAt) < istDayStart(now).getTime() + D) return 2;
  }
  const on = (code: RuleCode): boolean => set.rules.some((r) => r.code === code && r.enabled);
  if ((on("chase_fee") && feeDueSoon(f, now)) || (on("remind_draft") && draftLeft(f, now, set.params.remind_days))) return 3;
  return t - ms(f.lastContactAt ?? f.createdAt) >= set.params.quiet_days * D ? 4 : null;
}

export type QueueRow = { id: string; g: number; nextDueAt: string | null; createdAt: string };

/** Group, then follow-up due time (earliest first, none last), then enquiry age (oldest first). No score. */
export function compareQueue(a: QueueRow, b: QueueRow): number {
  if (a.g !== b.g) return a.g - b.g;
  if (a.nextDueAt !== b.nextDueAt) {
    if (a.nextDueAt === null) return 1;
    if (b.nextDueAt === null) return -1;
    if (ms(a.nextDueAt) !== ms(b.nextDueAt)) return ms(a.nextDueAt) - ms(b.nextDueAt);
  }
  if (ms(a.createdAt) !== ms(b.createdAt)) return ms(a.createdAt) - ms(b.createdAt);
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
