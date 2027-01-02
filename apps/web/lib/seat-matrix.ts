import { CATEGORIES, HORIZONTALS, TIE_BREAKS, type Category, type Horizontal } from "@newage/core/merit";

// What api.seat_matrix and api.merit_rules answer (20261231230200), and the plain sums and form reading of the Seat Matrix pages.
export const QUOTA_CODES = ["general", "management", "nri", "foreign", "supernumerary"] as const;
export type Quota = (typeof QUOTA_CODES)[number];
export const parseQuota = (v: string | undefined): Quota => QUOTA_CODES.find((q) => q === v) ?? "general";
export const CELL_HORIZONTALS = ["none", ...HORIZONTALS] as const;

export type Name = { en: string; hi: string };
/** filled counts the seats held by an offer and those confirmed; held is the first of the two. */
export type Cell = { id?: string; category: Category; horizontal: "none" | Horizontal; sanctioned: number; filled?: number; held?: number; remaining?: number };
export type QuotaSeats = { quota: Quota; published_at: string | null; cells: Cell[] };
export type Programme = { id: string; name: Name; can_manage: boolean; detail: boolean; total: number; filled: number; remaining: number; quotas?: QuotaSeats[] };
export type Intake = { id: string; academic_year: string; opens_on: string | null; closes_on: string | null };
export type SeatMatrix = { granted: true; code: string; intakes: Intake[]; intake_id: string | null; programmes: Programme[] };
export type Refused = { granted: false; code: string };
export type RuleVersion = { version: number; rules: import("@newage/core/merit").Rules; saved_at: string; saved_by_name: string | null };
export type MeritRules = { granted: true; programme: { id: string; name: Name } | null; academic_year: string | null; latest: RuleVersion | null; versions: RuleVersion[] };

/** Seats and seats left of each category, all quotas and horizontals together. left is null where nothing is said about what is taken. */
export function categoryTotals(p: Programme): Record<Category, { seats: number; left: number | null }> {
  const out = Object.fromEntries(CATEGORIES.map((c) => [c, { seats: 0, left: p.detail ? 0 : null }])) as Record<Category, { seats: number; left: number | null }>;
  for (const cell of (p.quotas ?? []).flatMap((q) => q.cells)) {
    const t = out[cell.category];
    t.seats += cell.sanctioned;
    if (t.left !== null) t.left += cell.remaining ?? 0;
  }
  return out;
}

/** The latest day a list of the programme was published, over its quotas. */
export const publishedOn = (p: Programme): string | null => (p.quotas ?? []).map((q) => q.published_at).filter((d): d is string => Boolean(d)).sort().at(-1) ?? null;

const indiaDay = (d: Date): string => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);

/** Whole days from today (India) to the closing date, negative once it is past. */
export const closingDays = (closesOn: string, now: Date): number => Math.round((Date.parse(closesOn) - Date.parse(indiaDay(now))) / 86_400_000);

/** Programme and category pairs that still have seats, once the intake closes in five days or fewer. */
export function openPairs(programmes: Programme[], closesOn: string | null, now: Date): number {
  if (!closesOn) return 0;
  const days = closingDays(closesOn, now);
  if (days < 0 || days > 5) return 0;
  return programmes.filter((p) => p.detail).reduce((n, p) => n + Object.values(categoryTotals(p)).filter((t) => (t.left ?? 0) > 0).length, 0);
}

export const seatField = (category: string, horizontal: string): string => `s_${category}_${horizontal}`;
/** The hidden field beside a box: the number it was opened with. */
export const openedField = (category: string, horizontal: string): string => `was_${category}_${horizontal}`;

const text = (form: { get(name: string): unknown }, name: string): string => {
  const v = form.get(name);
  return typeof v === "string" ? v.trim() : "";
};

/**
 * The cells of the posted quota whose number was changed since the page was opened (an empty box is 0 seats), so that a page opened
 * earlier does not undo what somebody else saved since. A box that arrives without its opening number is sent. null when a box is
 * not a whole number up to 10,000.
 * ponytail: two people changing the same box: the last one wins.
 */
export function seatCells(form: { get(name: string): unknown }): { category: Category; horizontal: string; sanctioned: number }[] | null {
  const cells = CATEGORIES.flatMap((category) => CELL_HORIZONTALS.map((horizontal) => ({ category, horizontal, typed: text(form, seatField(category, horizontal)) || "0" })));
  if (cells.some((c) => !/^\d{1,5}$/.test(c.typed) || Number(c.typed) > 10000)) return null;
  const changed = cells.filter((c) => {
    const name = openedField(c.category, c.horizontal);
    return typeof form.get(name) !== "string" || Number(text(form, name) || "0") !== Number(c.typed);
  });
  return changed.map(({ typed, ...c }) => ({ ...c, sanctioned: Number(typed) }));
}

/**
 * Whether a box of a refused save is one to mark: changed, and typed lower than what is taken of it (for one who reads that) or
 * than what is saved (for one who does not, so that nothing on their page says how many are taken).
 */
export function boxAtFault(detail: boolean, typed: string, opened: string, cell: Cell | undefined): boolean {
  const n = Number(typed || "0");
  return n !== Number(opened || "0") && n < ((detail ? cell?.filled : cell?.sanctioned) ?? 0);
}

// A refused form goes back into the address, so only plain numbers and known codes are kept, never text somebody typed.
const NUMBER = /^\d{1,6}(\.\d{1,8})?$/;
const FROM = [...CATEGORIES.filter((c) => c !== "gen"), ...HORIZONTALS] as readonly string[];
const TO = [...CATEGORIES, "same"] as readonly string[];

function kept(form: { get(name: string): unknown }, names: string[], ok: (name: string, v: string) => boolean): Record<string, string> {
  return Object.fromEntries(names.map((n) => [n, text(form, n)] as const).filter(([n, v]) => v !== "" && ok(n, v)));
}

/** A box that cannot be read goes back to the number it was opened with: left empty, the next press would save it as no seats. */
export function keptSeats(form: { get(name: string): unknown }): Record<string, string> {
  const plain = (v: string) => /^\d{1,6}$/.test(v);
  const names = CATEGORIES.flatMap((c) => CELL_HORIZONTALS.map((h) => [seatField(c, h), openedField(c, h)] as const));
  const back = names.filter(([box, was]) => text(form, box) !== "" && !plain(text(form, box)) && plain(text(form, was))).map(([box, was]) => [box, text(form, was)]);
  return { ...kept(form, names.flat(), (_, v) => plain(v)), ...Object.fromEntries(back) };
}

export const RULE_FIELDS = {
  weights: ["weight_class_10", "weight_class_12", "weight_degree", "weight_entrance", "entrance_out_of"],
  ties: TIE_BREAKS.map((_, i) => `tie_${i + 1}`),
  conversions: Array.from({ length: 12 }, (_, i) => [`from_${i + 1}`, `to_${i + 1}`]).flat(),
};

export const keptRules = (form: { get(name: string): unknown }): Record<string, string> =>
  kept(form, [...RULE_FIELDS.weights, ...RULE_FIELDS.ties, ...RULE_FIELDS.conversions], (n, v) =>
    n.startsWith("tie_") ? (TIE_BREAKS as readonly string[]).includes(v) : n.startsWith("from_") ? FROM.includes(v) : n.startsWith("to_") ? TO.includes(v) : NUMBER.test(v),
  );

export const CONVERSION_FROM = FROM;
export const CONVERSION_TO = TO;
