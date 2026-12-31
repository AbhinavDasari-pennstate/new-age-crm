import { OPTION_WORDS } from "@newage/core/forms";

// What the staff list of applications takes and returns (api.list_applications, api.application_counts).

export const APPLICATION_STATUSES = [
  "draft", "submitted", "fee_paid", "under_scrutiny", "docs_verified", "under_review", "shortlisted", "offer_issued", "accepted",
  "fee_received", "checks_complete", "admission_confirmed", "erp_handover_acknowledged", "withdrawn", "rejected", "waitlisted",
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];
export const QUOTAS = ["general", "management", "nri", "foreign", "supernumerary"] as const;
export const CATEGORIES = Object.keys(OPTION_WORDS["category"]!);

export type ApplicationRow = {
  id: string; application_number: string | null; first_name: string | null; last_name: string | null; lead_id: string | null;
  programmes: { id: string; name: { en: string; hi: string } }[]; academic_year: string; quota: (typeof QUOTAS)[number] | null;
  status: ApplicationStatus; submitted_at: string | null; updated_at: string; owner_name: string | null; minor: boolean;
};
type Refused = { granted: false; code: "no_access" | "mfa_required" | "not_permitted" };
export type ApplicationList = Refused | { granted: true; code: "ok"; total: number; rows: ApplicationRow[] };
export type ApplicationCounts = Refused | { granted: true; code: "ok"; counts: Partial<Record<ApplicationStatus, number>> };

/** The roles that hold the full sensitive grant and work with applications: only they are offered the category filter. */
export const canFilterByCategory = (roles: string[]): boolean => roles.some((r) => ["DIR", "SCR", "MOF"].includes(r));
/** The roles that may be told "needs accessibility support": the full grant, or the counsellor for their own lead. */
export const mayReadSupport = (roles: string[]): boolean => canFilterByCategory(roles) || roles.includes("CNS");

// The statuses whose scrutiny page the database opens (app.scrutiny_gate): the officer's queue, and verified files too for the merit
// officer, who may reopen them.
const SCRUTINY_STATUSES: Record<string, ApplicationStatus[]> = { SCR: ["fee_paid", "under_scrutiny"], MOF: ["fee_paid", "under_scrutiny", "docs_verified"] };
/** Whether a row of the list opens the scrutiny page. ponytail: by role and status only; an officer who also reads other programmes' applications in another role is refused by the page itself. */
export const scrutinyOpens = (roles: string[], status: ApplicationStatus): boolean => roles.some((r) => SCRUTINY_STATUSES[r]?.includes(status));

export type ApplicationFilters = Partial<Record<"q" | "status" | "programme_id" | "intake_id" | "quota" | "minor" | "category", string>>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHECK: Record<keyof ApplicationFilters, (v: string) => boolean> = {
  q: (v) => v.length <= 80,
  status: (v) => (APPLICATION_STATUSES as readonly string[]).includes(v),
  programme_id: (v) => UUID.test(v),
  intake_id: (v) => UUID.test(v),
  quota: (v) => (QUOTAS as readonly string[]).includes(v),
  minor: (v) => v === "true" || v === "false",
  category: (v) => CATEGORIES.includes(v),
};

/** The filters of an address or a form, keeping only values that name something. */
export function parseApplicationFilters(get: (k: string) => string | null | undefined): ApplicationFilters {
  const out: ApplicationFilters = {};
  for (const [k, ok] of Object.entries(CHECK) as [keyof ApplicationFilters, (v: string) => boolean][]) {
    const v = get(k)?.trim();
    if (v && ok(v)) out[k] = v;
  }
  return out;
}

/** The address of the list with these filters. The search text never goes into it: ?searched=1 says one is on. */
export function applicationsHref(f: ApplicationFilters, extra: Record<string, string | undefined> = {}): string {
  const { q, ...rest } = f;
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...rest, searched: q ? "1" : undefined, ...extra })) if (v) p.set(k, v);
  return p.size ? `/staff/applications?${p}` : "/staff/applications";
}
