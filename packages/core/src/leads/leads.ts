import type { ProtectedContact } from "../crypto/contact";
import { fromPgBytea } from "../crypto/contact";
import type { Envelope } from "../crypto/envelope";

// ---- bytea over PostgREST ---------------------------------------------------------------------------------------------------

/** PostgREST takes bytea as text: a backslash, an x and hex. */
export const toPgBytea = (b: Buffer | null): string | null => (b === null ? null : "\\x" + b.toString("hex"));

// ---- what the database is given for contact data (R1-M4 follow-up 7) --------------------------------------------------------
// These two builders are the only way the app makes the arguments of api.create_lead and api.update_lead_contact, and
// they take a ProtectedContact (the output of protectContact), never a phone number. There is no argument that carries
// a mask or an index that did not come from protectContact: the type has no way to hand one in. The database refuses a
// mask that holds a number (a CHECK on leads) as a second lock.

export type NewLead = {
  id: string;
  firstName: string;
  lastName?: string | null;
  dob: string | null;
  state?: string | null;
  city?: string | null;
  programmeIds?: string[];
  source?: string | null;
  assignNow?: boolean;
};

export function createLeadArgs(lead: NewLead, c: ProtectedContact): Record<string, unknown> {
  return {
    p_id: lead.id,
    p_first_name: lead.firstName,
    p_last_name: lead.lastName ?? null,
    p_dob: lead.dob,
    p_phone_enc: toPgBytea(c.leadContact.phone_enc),
    p_phone_bidx: c.leads.phone_bidx,
    p_phone_masked: c.leads.phone_masked,
    p_email_enc: toPgBytea(c.leadContact.email_enc),
    p_email_bidx: c.leads.email_bidx,
    p_email_masked: c.leads.email_masked,
    p_state: lead.state ?? null,
    p_city: lead.city ?? null,
    p_programme_ids: lead.programmeIds ?? [],
    p_source: lead.source ?? "walk-in",
    p_assign_now: lead.assignNow ?? true,
  };
}

export function updateLeadContactArgs(leadId: string, c: ProtectedContact): Record<string, unknown> {
  return {
    p_id: leadId,
    p_phone_enc: toPgBytea(c.leadContact.phone_enc),
    p_phone_bidx: c.leads.phone_bidx,
    p_phone_masked: c.leads.phone_masked,
    p_email_enc: toPgBytea(c.leadContact.email_enc),
    p_email_bidx: c.leads.email_bidx,
    p_email_masked: c.leads.email_masked,
  };
}

// ---- notes ------------------------------------------------------------------------------------------------------------------

/** A note or a follow-up reminder is encrypted with the lead's id bound in; the database holds ciphertext only. */
export async function sealNote(env: Envelope, leadId: string, text: string): Promise<string> {
  return toPgBytea(await env.encrypt(text, { field: "note", subjectId: leadId })) as string;
}

/** `subjectId` is the lead the line was written under (a merged lead's note keeps that lead's id). */
export async function openNote(env: Envelope, subjectId: string, bytea: string | null): Promise<string | null> {
  return bytea === null ? null : env.decrypt(fromPgBytea(bytea), { field: "note", subjectId });
}

// ---- the parent-start link --------------------------------------------------------------------------------------------------
// A minor never has their details stored by staff. The page says so and shows the link the parent opens to begin the
// application themselves (blueprint 7.0). The path is the parent-start route of the public site (R1-M6 owns it).

export const PARENT_START_PATH = "/start/parent";

export function parentStartLink(origin: string, programmeId?: string | null): string {
  const u = new URL(PARENT_START_PATH, origin);
  if (programmeId) u.searchParams.set("programme", programmeId);
  u.searchParams.set("src", "staff");
  return u.toString();
}

// ---- India Standard Time (UTC+5:30, no daylight saving) ---------------------------------------------------------------------

const IST_MS = 330 * 60_000;
const DAY_MS = 24 * 3600_000;

/** Midnight at the start of the IST day that contains `d`. */
export const istDayStart = (d: Date): Date => new Date(Math.floor((d.getTime() + IST_MS) / DAY_MS) * DAY_MS - IST_MS);

/** The IST week (Monday to Sunday) that contains `d`: its seven day starts, and the start of the next week. */
export function istWeek(d: Date): { days: Date[]; from: Date; to: Date } {
  const start = istDayStart(d);
  const weekday = (new Date(start.getTime() + IST_MS).getUTCDay() + 6) % 7; // Monday is 0
  const from = new Date(start.getTime() - weekday * DAY_MS);
  return { days: Array.from({ length: 7 }, (_, i) => new Date(from.getTime() + i * DAY_MS)), from, to: new Date(from.getTime() + 7 * DAY_MS) };
}

/** The day of the week of an IST day start, 0 for Monday. */
export const istWeekday = (dayStart: Date): number => (new Date(dayStart.getTime() + IST_MS).getUTCDay() + 6) % 7;

// ---- filters ---------------------------------------------------------------------------------------------------------------

export const QUICK_FILTERS = ["untouched", "overdue", "unassigned", "mine"] as const;
export type QuickFilter = (typeof QUICK_FILTERS)[number];
export const LEAD_SORTS = ["recent", "oldest", "quiet", "name"] as const;
export type LeadSort = (typeof LEAD_SORTS)[number];

export type LeadFilters = Partial<{
  q: string;
  stage: string;
  sub_reason: string;
  source: string;
  campaign: string;
  programme_id: string;
  owner_id: string;
  team_id: string;
  state: string;
  city: string;
  verified: "true" | "false";
  minor: "true" | "false";
  created_from: string;
  created_to: string;
  active_from: string;
  active_to: string;
  quick: QuickFilter;
}>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TEXT_KEYS = ["q", "stage", "sub_reason", "source", "campaign", "state", "city"] as const;
const UUID_KEYS = ["programme_id", "team_id"] as const;

/** Filters from a query string. What does not fit is dropped, so the database only ever sees values of the right shape. */
export function parseFilters(get: (key: string) => string | null | undefined): LeadFilters {
  const f: Record<string, string> = {};
  for (const k of TEXT_KEYS) {
    const v = get(k)?.trim();
    if (v) f[k] = v.slice(0, 80);
  }
  for (const k of UUID_KEYS) {
    const v = get(k);
    if (v && UUID.test(v)) f[k] = v;
  }
  const owner = get("owner_id");
  if (owner === "none" || (owner && UUID.test(owner))) f.owner_id = owner;
  for (const k of ["verified", "minor"] as const) {
    const v = get(k);
    if (v === "true" || v === "false") f[k] = v;
  }
  for (const k of ["created_from", "created_to", "active_from", "active_to"] as const) {
    const v = get(k);
    // The "to" day is inclusive for the person, so the database gets the start of the day after it.
    if (v && DAY.test(v)) f[k] = new Date(istDayStart(new Date(`${v}T12:00:00Z`)).getTime() + (k.endsWith("_to") ? DAY_MS : 0)).toISOString();
  }
  const quick = get("quick");
  if (quick && (QUICK_FILTERS as readonly string[]).includes(quick)) f.quick = quick;
  return f as LeadFilters;
}

/** The query string that makes the same filters again (dates go back to a day). */
export function filtersToQuery(f: LeadFilters, extra: Record<string, string | undefined> = {}): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) {
    if (!v) continue;
    const isDay = k.endsWith("_from") || k.endsWith("_to");
    p.set(k, isDay ? new Date(new Date(v).getTime() + IST_MS - (k.endsWith("_to") ? DAY_MS : 0)).toISOString().slice(0, 10) : v);
  }
  for (const [k, v] of Object.entries(extra)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : "";
}

// ---- export ----------------------------------------------------------------------------------------------------------------

/** A cell for a spreadsheet. A value that starts with = + - @ or a control character would run as a formula in Excel or Sheets: it is made text. */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export type ExportRow = {
  enquiry_ref: string;
  first_name: string | null;
  last_name: string | null;
  phone_masked: string | null;
  email_masked: string | null;
  state: string | null;
  city: string | null;
  stage: string;
  created_at: string;
};

export const EXPORT_HEADER = ["Reference", "Name", "Phone", "Email", "State", "City", "Stage", "Added"] as const;

export function leadsCsv(rows: ExportRow[]): string {
  const lines = rows.map((r) =>
    [r.enquiry_ref, [r.first_name, r.last_name].filter(Boolean).join(" "), r.phone_masked, r.email_masked, r.state, r.city, r.stage, r.created_at.slice(0, 10)].map(csvCell).join(","),
  );
  return [EXPORT_HEADER.join(","), ...lines].join("\r\n") + "\r\n";
}

// ---- age ------------------------------------------------------------------------------------------------------------------

/** True when someone born on `dob` (YYYY-MM-DD) has had their 18th birthday by `today`. The database decides again (app.is_adult). */
export function isAdultOn(dob: string, today: Date): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dob);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return false;
  const t = new Date(today.getTime() + IST_MS); // the date in India
  const ty = t.getUTCFullYear() - y;
  const had = t.getUTCMonth() + 1 > mo || (t.getUTCMonth() + 1 === mo && t.getUTCDate() >= d);
  return (had ? ty : ty - 1) >= 18;
}
