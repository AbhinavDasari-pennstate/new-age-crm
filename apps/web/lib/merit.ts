import type { Category, Horizontal, LeftOut, MeritApplicant, MeritCell, Part, Rules, ScoreReason, TiedBy } from "@newage/core/merit";
import { fmtCount } from "./count";
import type { Lang } from "./messages";
import { categorySaid, categoryShort, merit, mfill, type MeritKey } from "./merit-copy";
import type { Intake, Name, Quota } from "./seat-matrix";

// What the merit list and score functions answer (20261231230200 and 20261231231000), and the words of a row.

export type HomeRow = {
  programme_id: string; name: Name; quota: Quota; seats: number; ready: number; not_ready: number; state: "none" | "draft" | "published";
  generated_at: string | null; published_at: string | null; rule_version: number | null; ranked: number; seated: number; waiting: number;
};
export type MeritHome = { granted: true; intakes: Intake[]; intake_id: string | null; rows: HomeRow[] };

export const SHOWS = ["all", "gen", "ews", "obc_ncl", "sc", "st", "waiting", "left_out"] as const;
export type Show = (typeof SHOWS)[number];
export const parseShow = (v: string): Show => SHOWS.find((s) => s === v) ?? "all";
export const PAGE_SIZE = 100;

export type ListRow = {
  application_id: string; application_number: string; first_name: string; last_name: string | null; category: Category;
  rank_overall: number | null; rank_category: number | null; score: number | null; parts: Partial<Record<Part, string>>; tied_by: TiedBy | null;
  seat: { category: Category; horizontal: "none" | Horizontal } | null; left_out: LeftOut | null; unproven: boolean; said: Category | null;
};
export type ListCell = MeritCell & { given: number };
export type Stale = "rules" | "seats" | "people" | "facts" | "unranked";
export type MeritList = {
  granted: true; programme: { id: string; name: Name } | null; academic_year: string | null; state: "none" | "draft" | "published";
  run_id: string | null; stale: Stale | null; own_draft: boolean; rule_version: number | null; latest_rule_version: number | null; rules: Rules | null;
  generated_at: string | null; generated_by_name: string | null; published_at: string | null; published_by_name: string | null; cells: ListCell[];
  counts: { ranked: number; seated: number; waiting: number; left_out: number; new_since: number; not_ready: number };
  total: number; rows: ListRow[];
};
export type MeritInputs =
  | { granted: false; code: string }
  | { granted: true; code: "ok"; rule_version: number; rules: Rules; cells: MeritCell[]; applicants: MeritApplicant[] }
  | { granted: true; code: "no_rules" | "no_seats" };

export type ScoreImport = {
  id: string; label: string; sha256: string; heading: string; rows_total: number; matched: number; at: string; by_name: string | null;
  counts: Partial<Record<ScoreReason | "matched", number>>; errors: { row: number; reason: ScoreReason }[]; programmes: { id: string; name: Name }[];
};
export type ScoreImports = { granted: true; intakes: Intake[]; intake_id: string | null; programmes: { id: string; name: Name }[]; imports: ScoreImport[] };

/** A score as it is: at most 8 decimals, no closing zeros, never an exponent. */
export const scoreText = (n: number): string => n.toFixed(8).replace(/\.?0+$/, "");

/** The score beside a person in the margin. The full figure, which is what is compared, stands with the marks where this hides digits. */
export const marginScore = (n: number): string => n.toFixed(2);

/** The rows of a file that were matched. `matched` itself counts applications, and one row can give two of a person's their score. */
export const rowsMatched = (i: Pick<ScoreImport, "matched" | "counts">): number => i.counts.matched ?? i.matched;

const REASONS: ScoreReason[] = ["not_found", "no_score", "twice", "ambiguous"];
const ROWS_SHOWN = 50;

/** The rows of a file that were not stored: how many, then one line for each reason with the rows an officer can look at. */
export function notStored(i: Pick<ScoreImport, "counts" | "errors">, lang: Lang): { head: string; lines: string[] } | null {
  const t = merit(lang);
  const total = REASONS.reduce((n, r) => n + (i.counts[r] ?? 0), 0);
  if (!total) return null;
  const lines = REASONS.filter((r) => i.counts[r]).map((reason) => {
    const n = i.counts[reason]!;
    const rows = i.errors.filter((e) => e.reason === reason).map((e) => e.row).slice(0, ROWS_SHOWN);
    const more = n > rows.length ? mfill(t("rowsMore"), { n: fmtCount(n - rows.length) }) : "";
    return mfill(t(n === 1 ? "oneRowLeft" : "rowsLeft"), { reason: t(`r_${reason}`), rows: rows.join(", ") + more });
  });
  return { head: mfill(t(total === 1 ? "notStoredOne" : "notStored"), { n: fmtCount(total) }), lines };
}

export function marksLine(parts: Partial<Record<Part, string>>, lang: Lang): string {
  const t = merit(lang);
  const line = (["class_10", "class_12", "degree", "entrance"] as const).flatMap((p) => (parts[p] === undefined ? [] : [mfill(t(`mk_${p}`), { v: parts[p] })])).join(", ");
  return line.charAt(0).toUpperCase() + line.slice(1);
}

export function rowWords(r: ListRow, lang: Lang): { category: string; seat: string | null; marks: string; tie: string | null; said: string | null; leftOut: string | null } {
  const t = merit(lang);
  const cat = categoryShort(lang, r.category);
  let seat = r.seat ? mfill(t("seatOf"), { cat: categoryShort(lang, r.seat.category) }) + (r.seat.horizontal === "none" ? "" : t(`seat_${r.seat.horizontal}`)) : null;
  // A reserved seat held by somebody of another category got there by a conversion rule, which the row has to say.
  if (seat && r.seat && r.seat.category !== "gen" && r.seat.category !== r.category) seat = mfill(t("movedSeat"), { seat, cat: categoryShort(lang, r.seat.category) });
  const full = r.score !== null && Number(marginScore(r.score)) !== r.score ? mfill(t("mk_score"), { v: scoreText(r.score) }) : "";
  const decided = r.tied_by ? t(`by_${r.tied_by}`) : "";
  return {
    category: r.rank_category === null ? mfill(t("catOnly"), { cat }) : mfill(t("catRank"), { cat, n: r.rank_category }),
    seat: r.left_out ? null : (seat ?? t("waitingWord")),
    marks: [full, marksLine(r.parts, lang)].filter(Boolean).join(", "),
    // The rule that put this person below the one just above, whose score is the same.
    tie: r.tied_by && r.rank_overall ? mfill(t("sameAs"), { n: r.rank_overall - 1, rule: decided.charAt(0).toUpperCase() + decided.slice(1) }) : null,
    said: r.said ? mfill(t("said"), { cat: categorySaid(lang, r.said) }) : null,
    leftOut: r.left_out ? t(`lo_${r.left_out}` as MeritKey) : null,
  };
}

export function homeState(r: Omit<HomeRow, "programme_id">, lang: Lang): string {
  const t = merit(lang);
  if (r.state === "published") return mfill(t("stPublished"), { given: r.seated, waiting: r.waiting });
  if (r.state === "draft") return mfill(t("stDraft"), { n: r.ranked });
  if (r.seats === 0) return t("noSeatsRow");
  if (r.rule_version === null) return t("stNoRules");
  return t("noList");
}
