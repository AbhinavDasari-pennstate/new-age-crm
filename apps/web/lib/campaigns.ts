import type { CampaignState, Count } from "./campaigns-api";
import { cmfill, cmtext, type CampaignKey } from "./campaigns-copy";
import { fmtCount } from "./count";
import { fmtDate, fmtDM, fmtTime } from "./dates";
import { text, type CopyKey } from "./leads-copy";
import type { Lang } from "./messages";

// What the three Campaigns pages share: the falling table of who is left out and why, the words for a state, and a saved view's
// filters in words.
export const CAMPAIGNS = "/staff/campaigns";
export const ACTION = `${CAMPAIGNS}/action`;

type Channel = "sms" | "whatsapp" | "email";
const CHANNEL_NAME: Record<Channel, string> = { sms: "SMS", whatsapp: "WhatsApp", email: "email" };
const LEFT: Record<string, CampaignKey | CopyKey | [string, string]> = {
  minor_marketing: ["Under 18, or no date of birth", "18 से कम, या जन्मतिथि नहीं"],
  no_opt_in: ["No consent for {channel} marketing", "{channel} मार्केटिंग की सहमति नहीं"],
  no_opt_in_for_number: ["No consent for this number or address", "इस नंबर या पते की सहमति नहीं"],
  withdrawn: ["Withdrew consent, or wrote STOP", "सहमति वापस ली, या STOP लिखा"],
  marketing_blocked: ["Came in without agreeing to marketing", "मार्केटिंग की सहमति के बिना आए"],
  no_contact: ["No phone number or email address", "फ़ोन नंबर या ईमेल पता नहीं"],
  handover_open: ["Turned 18, own consent awaited", "18 के हुए, अपनी सहमति बाकी"],
  lead_unavailable: ["Profile not available", "प्रोफ़ाइल उपलब्ध नहीं"],
  same_contact: ["Same number or address as one already counted", "पहले गिने गए जैसा ही नंबर या पता"],
};

/** The words for a code the audience leaves out with, or null for one it has no words for. */
export function leftOutWords(lang: Lang, code: string, channel: Channel): string | null {
  const pair = Object.hasOwn(LEFT, code) ? (LEFT[code] as [string, string]) : null;
  return pair ? cmfill(pair[lang === "hi" ? 1 : 0], { channel: CHANNEL_NAME[channel] }) : null;
}

export type TableLine = { label: string; left: number | null; stay: number };

/** In the saved view, less each reason (a reason with 0 is not shown), down to the audience. The lines always add up. */
export function audienceTable(lang: Lang, inView: number, leftOut: Count[], channel: Channel): TableLine[] {
  let stay = inView;
  let other = 0;
  const lines: TableLine[] = [{ label: cmtext(lang, "inView"), left: null, stay }];
  const take = (label: string, n: number) => {
    stay -= n;
    lines.push({ label, left: n, stay });
  };
  for (const { code, n } of leftOut) {
    const label = leftOutWords(lang, code, channel);
    if (n <= 0) continue;
    if (label) take(label, n);
    else other += n;
  }
  if (other > 0) take(cmtext(lang, "otherReasons"), other);
  lines.push({ label: cmtext(lang, "audience"), left: null, stay });
  return lines;
}

/** "5 July, 10:30": an India date and time. */
const when = (iso: string, lang: Lang): string => `${new Intl.DateTimeFormat(lang === "hi" ? "hi-IN" : "en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "long" }).format(new Date(iso))}, ${new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }).format(new Date(iso))}`;

// The database stamps "Send now" with its own clock, which may be a little ahead of this server's: a start within a minute is now.
export const startsLater = (iso: string | null, now: Date): boolean => iso !== null && new Date(iso).getTime() - now.getTime() > 60_000;

export function stateLine(lang: Lang, c: { state: CampaignState; waiting: number | null; scheduled_at: string | null }, now: Date): string {
  if (c.state === "draft") return cmtext(lang, "stDraft");
  if (c.state === "stopped") return cmtext(lang, "stStopped");
  if (!c.waiting) return cmtext(lang, "stSent");
  if (startsLater(c.scheduled_at, now)) return cmfill(cmtext(lang, "stScheduled"), { when: when(c.scheduled_at!, lang) });
  return cmfill(cmtext(lang, "stLeaving"), { n: fmtCount(c.waiting) });
}

/** 18 Dec, 10:40 am */
export const dateTime = (iso: string, lang: Lang): string => `${fmtDM(iso, lang)}, ${fmtTime(iso, lang)}`;

export type FilterNames = {
  stage: (code: string) => string;
  subReason: (code: string) => string;
  source: (code: string) => string;
  programme: (id: string) => string | null;
  owner: (id: string) => string | null;
  team: (id: string) => string | null;
};
const QUICK: Record<string, CopyKey> = { untouched: "quickUntouched", overdue: "quickOverdue", unassigned: "quickUnassigned", mine: "quickMine" };

/** A saved view's filters in the words of the Leads page, never an id. Dates are India days; an "until" day is included. */
export function filterLines(lang: Lang, filters: Record<string, string>, names: FilterNames): string[] {
  const f = filters;
  const lines: string[] = [];
  const add = (label: string, value: string) => lines.push(`${label}: ${value}`);
  const yes = (v: string) => text(lang, v === "true" ? "fYes" : "fNo");
  const day = (iso: string, back: number) => fmtDate(new Date(new Date(iso).getTime() - back), lang);
  if (f.stage) add(text(lang, "fStage"), names.stage(f.stage));
  if (f.sub_reason) add(text(lang, "reason"), names.subReason(f.sub_reason));
  if (f.source) add(text(lang, "fSource"), names.source(f.source));
  if (f.campaign) add(cmtext(lang, "fCampaign"), f.campaign);
  if (f.programme_id) add(text(lang, "fProgramme"), names.programme(f.programme_id) ?? cmtext(lang, "oneProgramme"));
  if (f.owner_id) add(text(lang, "fOwner"), f.owner_id === "none" ? text(lang, "fNobody") : (names.owner(f.owner_id) ?? cmtext(lang, "onePerson")));
  if (f.team_id) add(text(lang, "fTeam"), names.team(f.team_id) ?? cmtext(lang, "oneTeam"));
  if (f.state) add(text(lang, "fState"), f.state);
  if (f.city) add(cmtext(lang, "fCity"), f.city);
  if (f.verified) add(text(lang, "fVerified"), yes(f.verified));
  if (f.minor) add(cmtext(lang, "fMinor"), yes(f.minor));
  if (f.created_from) add(text(lang, "fFrom"), day(f.created_from, 0));
  if (f.created_to) add(text(lang, "fTo"), day(f.created_to, 1));
  if (f.active_from) add(cmtext(lang, "fActiveFrom"), day(f.active_from, 0));
  if (f.active_to) add(cmtext(lang, "fActiveTo"), day(f.active_to, 1));
  if (f.quick && QUICK[f.quick]) lines.push(text(lang, QUICK[f.quick]!));
  return lines;
}
