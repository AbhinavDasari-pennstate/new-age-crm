import { CATEGORIES, HORIZONTALS, PARTS, type Category, type Horizontal, type Part, type Rules, type TieBreak } from "./rules";

// The merit engine (blueprint 7.17, one round): who ranks where and which seat each takes. Pure: no clock, no randomness, and no
// float in a comparison. The same people and seats in any order give the same answer.

/** A mark as the database gives it: a JSON number or text with at most 8 decimals. */
export type Mark = number | string | null;
export type MeritCell = { id: string; category: Category; horizontal: "none" | Horizontal; sanctioned: number };
export type MeritApplicant = {
  application_id: string;
  application_number: string;
  category: Category;
  horizontals: Horizontal[];
  class_10: Mark;
  class_12: Mark;
  degree: Mark;
  entrance: Mark;
  /** YYYY-MM-DD. */
  born: string | null;
  /** A timestamp as the database writes it in JSON. */
  sent_at: string | null;
  hash: string;
};
export type LeftOut = "no_class_10" | "no_class_12" | "no_degree" | "no_entrance" | "entrance_above_max";
export type TiedBy = TieBreak | "application_number";
/** One entry of api.svc_save_merit_draft. Either ranked (ranks and a score) or left out (none of them, and no seat). */
export type MeritEntry = {
  application_id: string;
  category: Category;
  rank_overall: number | null;
  rank_category: number | null;
  score: number | null;
  seat_matrix_id: string | null;
  parts: Partial<Record<Part, string>>;
  tied_by: TiedBy | null;
  input_hash: string;
  left_out: LeftOut | null;
};

/** A mark in plain decimals. String() would write a very small JSON number with an exponent. */
const textOf = (v: number | string): string => (typeof v === "number" ? v.toFixed(8).replace(/\.?0+$/, "") : v.trim());

const ONE = 100_000_000n;

/** Hundred-millionths, read from the text of a mark, so that no float is ever multiplied. */
function scaled(v: number | string): bigint {
  const m = /^(\d+)(?:\.(\d{1,8})0*)?$/.exec(textOf(v));
  if (!m) throw new Error("a mark is not a number with at most 8 decimals");
  return BigInt(m[1] as string) * ONE + BigInt((m[2] ?? "").padEnd(8, "0"));
}

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Microseconds since 1970: Date.parse keeps milliseconds only, so the fraction is read on its own. */
function instant(text: string): number {
  const m = /^(.*T\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?(Z|[+-]\d\d:?\d\d)$/.exec(text);
  const ms = m ? Date.parse(`${m[1]}${m[3]}`) : Number.NaN;
  if (!m || Number.isNaN(ms)) throw new Error("a sent time is not a timestamp");
  return ms * 1000 + Number((m[2] ?? "").padEnd(6, "0"));
}

type Person = {
  a: MeritApplicant;
  parts: Partial<Record<Part, string>>;
  /** What each tie-break compares, the higher first; null goes after every value. */
  keys: (bigint | null)[];
  score: bigint;
  leftOut: LeftOut | null;
};

function assess(a: MeritApplicant, rules: Rules, weighted: Part[], outOf: bigint): Person {
  const marks = {} as Record<Part, bigint | null>;
  const parts: Partial<Record<Part, string>> = {};
  for (const p of PARTS) {
    const used = rules.weights[p] !== undefined || rules.tie_breaks.includes(p);
    const v = used ? a[p] : null;
    marks[p] = v === null ? null : scaled(v);
    if (v !== null) parts[p] = typeof v === "number" ? textOf(v) : v;
  }
  const keys = rules.tie_breaks.map((t) => {
    if (t === "older") return a.born === null ? null : -BigInt(a.born.replaceAll("-", ""));
    if (t === "applied_first") return a.sent_at === null ? null : -BigInt(instant(a.sent_at));
    return marks[t];
  });
  const missing = weighted.find((p) => marks[p] === null);
  const above = marks.entrance !== null && marks.entrance > outOf;
  const leftOut: LeftOut | null = missing ? `no_${missing}` : above ? "entrance_above_max" : null;

  // Sum of weight x mark / its maximum (100, or entrance_out_of), rounded half up at the eighth decimal, all in whole numbers.
  const hundred = 100n * ONE;
  const maxEntrance = outOf || 1n;
  let top = 0n;
  if (!leftOut) {
    for (const p of weighted) top += BigInt(rules.weights[p] as number) * (marks[p] as bigint) * (p === "entrance" ? hundred : maxEntrance);
  }
  const bottom = hundred * maxEntrance;
  return { a, parts, keys, score: (2n * top * ONE + bottom) / (2n * bottom), leftOut };
}

/** The first tie-break that puts the two apart, and which comes first. */
function tie(x: Person, y: Person, rules: Rules): { by: TiedBy; order: number } {
  for (let i = 0; i < rules.tie_breaks.length; i++) {
    const a = x.keys[i] ?? null;
    const b = y.keys[i] ?? null;
    if (a === b) continue;
    return { by: rules.tie_breaks[i] as TieBreak, order: a === null ? 1 : b === null || a > b ? -1 : 1 };
  }
  return { by: "application_number", order: byCodeUnit(x.a.application_number, y.a.application_number) || byCodeUnit(x.a.application_id, y.a.application_id) };
}

// ---- seats -------------------------------------------------------------------------------------------------------------

/** Seats of one cell in one pool. A converted seat moves to another slot and keeps its cell. */
type Slot = { cell: string; pool: Category; horizontal: "none" | Horizontal; seats: number; taken: number };

const TRIED = [...HORIZONTALS, "none"] as const;

/** The general pool first, open to everyone in rank order; then each reserved pool for its own people who have no seat yet. */
function allocate(ranked: Person[], slots: Slot[]): (string | null)[] {
  const seat: (string | null)[] = ranked.map(() => null);
  for (const s of slots) s.taken = 0;
  for (const pool of CATEGORIES) {
    const here = TRIED.flatMap((h) => slots.filter((s) => s.pool === pool && s.horizontal === h));
    let free = here.reduce((n, s) => n + s.seats, 0);
    for (let i = 0; i < ranked.length && free > 0; i++) {
      const p = (ranked[i] as Person).a;
      if (seat[i] !== null || (pool !== "gen" && p.category !== pool)) continue;
      const s = here.find((x) => x.taken < x.seats && (x.horizontal === "none" || p.horizontals.includes(x.horizontal)));
      if (!s) continue;
      s.taken++;
      free--;
      seat[i] = s.cell;
    }
  }
  return seat;
}

function seatsFor(ranked: Person[], cells: MeritCell[], rules: Rules): (string | null)[] {
  const slots: Slot[] = [...cells]
    .sort((a, b) => byCodeUnit(a.id, b.id))
    .map((c) => ({ cell: c.id, pool: c.category, horizontal: c.horizontal, seats: c.sanctioned, taken: 0 }));
  let seat = allocate(ranked, slots);
  const seated = () => seat.filter((s) => s !== null).length;
  const waits = (pool?: string) => ranked.some((p, i) => seat[i] === null && (pool === undefined || p.a.category === pool));

  /** What nobody took in `from` goes to `to`, and all is worked out again, until `from` has nothing it may give. */
  const convert = ({ from, to }: Rules["conversions"][number]): boolean => {
    const horizontal = to === "same";
    let moved = false;
    // Each turn moves at least one seat out of `from` and none back in, so it ends.
    while (waits()) {
      // A category's seat does not leave it while one of its own people waits.
      if (!horizontal && waits(from)) break;
      const over = slots.filter((s) => (horizontal ? s.horizontal : s.pool) === from && s.seats > s.taken);
      if (over.length === 0) break;
      for (const s of over) {
        const free = s.seats - s.taken;
        s.seats = s.taken;
        const pool = to === "same" ? s.pool : to;
        const into = slots.find((x) => x.cell === s.cell && x.pool === pool && x.horizontal === "none" && x !== s);
        if (into) into.seats += free;
        else slots.push({ cell: s.cell, pool, horizontal: "none", seats: free, taken: 0 });
      }
      seat = allocate(ranked, slots);
      moved = true;
    }
    return moved;
  };

  // A later conversion can free a seat an earlier one would move, so the list is gone through again. Two categories that hand
  // their seats to each other would go round for ever: stop after as many rounds in a row as there are conversions in which no
  // more people got a seat than before.
  let most = seated();
  for (let idle = 0; idle < rules.conversions.length; ) {
    let moved = false;
    for (const c of rules.conversions) moved = convert(c) || moved;
    if (!moved) break;
    const now = seated();
    idle = now > most ? 0 : idle + 1;
    most = Math.max(most, now);
  }
  return seat;
}

// ------------------------------------------------------------------------------------------------------------------------

export function rankMerit({ rules, cells, applicants }: { rules: Rules; cells: MeritCell[]; applicants: MeritApplicant[] }): { entries: MeritEntry[] } {
  const weighted = PARTS.filter((p) => rules.weights[p] !== undefined);
  const outOf = rules.entrance_out_of === undefined ? 0n : scaled(rules.entrance_out_of);
  const people = applicants.map((a) => assess(a, rules, weighted, outOf));
  const ranked = people
    .filter((p) => !p.leftOut)
    .sort((x, y) => (x.score === y.score ? tie(x, y, rules).order : x.score > y.score ? -1 : 1));
  const seat = seatsFor(ranked, cells, rules);
  const inCategory = new Map<Category, number>();
  const entry = (p: Person): MeritEntry => ({
    application_id: p.a.application_id, category: p.a.category, rank_overall: null, rank_category: null, score: null, seat_matrix_id: null,
    parts: p.parts, tied_by: null, input_hash: p.a.hash, left_out: p.leftOut,
  });
  const entries = ranked.map((p, i): MeritEntry => {
    const rank = (inCategory.get(p.a.category) ?? 0) + 1;
    inCategory.set(p.a.category, rank);
    const above = ranked[i - 1];
    return {
      ...entry(p), rank_overall: i + 1, rank_category: rank, score: Number(p.score) / Number(ONE), seat_matrix_id: seat[i] ?? null,
      tied_by: above && above.score === p.score ? tie(above, p, rules).by : null,
    };
  });
  const out = people
    .filter((p) => p.leftOut)
    .sort((x, y) => byCodeUnit(x.a.application_number, y.a.application_number) || byCodeUnit(x.a.application_id, y.a.application_id));
  return { entries: [...entries, ...out.map(entry)] };
}
