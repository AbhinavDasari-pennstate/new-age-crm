import { describe, expect, it } from "vitest";
import { rankMerit, type MeritApplicant, type MeritCell, type MeritEntry } from "./engine";
import type { Category, Horizontal, Rules } from "./rules";

// Every number below is worked out by hand in the comment beside it.

const person = (no: string, o: Partial<MeritApplicant> = {}): MeritApplicant => ({
  application_id: `id-${no}`, application_number: no, category: "gen", horizontals: [], class_10: null, class_12: null, degree: null, entrance: null,
  born: "2000-01-01", sent_at: "2027-01-05T10:00:00+05:30", hash: `h-${no}`, ...o,
});
const cell = (category: Category, horizontal: "none" | Horizontal, sanctioned: number): MeritCell => ({ id: `${category}-${horizontal}`, category, horizontal, sanctioned });
const rules = (o: Partial<Rules> = {}): Rules => ({ weights: { class_12: 100 }, tie_breaks: [], conversions: [], ...o });
const run = (applicants: MeritApplicant[], r: Rules = rules(), cells: MeritCell[] = []): MeritEntry[] => rankMerit({ rules: r, cells, applicants }).entries;
const of = (e: MeritEntry[], no: string): MeritEntry => e.find((x) => x.application_id === `id-${no}`) as MeritEntry;
const order = (e: MeritEntry[]): string[] => e.filter((x) => x.rank_overall !== null).map((x) => x.application_id.slice(3));
/** Who sits where, as "person:cell", those without a seat left out. */
const seats = (e: MeritEntry[]): string[] => e.filter((x) => x.seat_matrix_id).map((x) => `${x.application_id.slice(3)}:${x.seat_matrix_id}`).sort();

describe("the score", () => {
  it("adds two parts", () => {
    // class 12: 40 x 91.2 / 100 = 36.48; entrance: 60 x 612 / 800 = 45.9; total 82.38
    const e = run([person("A", { class_12: 91.2, entrance: "612" })], rules({ weights: { class_12: 40, entrance: 60 }, entrance_out_of: 800 }));
    expect(of(e, "A")).toMatchObject({ score: 82.38, parts: { class_12: "91.2", entrance: "612" }, rank_overall: 1, left_out: null, input_hash: "h-A" });
  });

  it("adds three parts", () => {
    // 20 x 80 / 100 = 16; 30 x 90 / 100 = 27; 50 x 500 / 800 = 31.25; total 74.25
    const e = run([person("A", { class_10: "80.00", class_12: 90, entrance: 500 })], rules({ weights: { class_10: 20, class_12: 30, entrance: 50 }, entrance_out_of: 800 }));
    expect(of(e, "A").score).toBe(74.25);
  });

  it("rounds half up at the eighth decimal, and two people equal only after rounding are tied", () => {
    const r = rules({ weights: { entrance: 100 }, entrance_out_of: 800 });
    // 612.00000004 / 8 = 76.500000005, which rounds up to 76.50000001; 612.00000008 / 8 = 76.50000001 exactly.
    const e = run([person("A", { entrance: "612.00000004" }), person("B", { entrance: 612.00000008 })], r);
    expect(e.map((x) => [x.application_id, x.score, x.tied_by])).toEqual([["id-A", 76.50000001, null], ["id-B", 76.50000001, "application_number"]]);
    // Below the half it rounds down: 612.00000003 / 8 = 76.50000000375, 76.5.
    expect(of(run([person("C", { entrance: "612.00000003" })], r), "C").score).toBe(76.5);
  });

  it("keeps two percentiles apart that differ only after the fourth decimal", () => {
    // Both would be 98.1235 or 98.1234 at four decimals. B has the higher one and the higher application number.
    const e = run([person("A", { entrance: "98.1234321" }), person("B", { entrance: 98.1234567 })], rules({ weights: { entrance: 100 }, entrance_out_of: 100 }));
    expect(e.map((x) => [x.application_id, x.score, x.tied_by])).toEqual([["id-B", 98.1234567, null], ["id-A", 98.1234321, null]]);
  });

  it("reads a mark that JavaScript would write with an exponent", () => {
    // String(1e-7) is "1e-7".
    const e = run([person("A", { class_12: 1e-7 })]);
    expect(of(e, "A")).toMatchObject({ score: 1e-7, parts: { class_12: "0.0000001" } });
  });
});

describe("tie-breaks", () => {
  // A has the lower application number, so it would win a tie that nothing else decided. B wins on the rule.
  const cases: [string, Rules, Partial<MeritApplicant>, Partial<MeritApplicant>][] = [
    ["class_10", rules({ tie_breaks: ["class_10"] }), { class_10: 70 }, { class_10: 90 }],
    ["class_12", rules({ weights: { class_10: 100 }, tie_breaks: ["class_12"] }), { class_10: 80, class_12: 70 }, { class_10: 80, class_12: 90 }],
    ["degree", rules({ tie_breaks: ["degree"] }), { degree: 60 }, { degree: 61 }],
    ["entrance", rules({ tie_breaks: ["entrance"], entrance_out_of: 800 }), { entrance: 400 }, { entrance: 401 }],
    ["older", rules({ tie_breaks: ["older"] }), { born: "2005-03-01" }, { born: "2004-03-01" }],
    ["applied_first", rules({ tie_breaks: ["applied_first"] }), { sent_at: "2027-01-05T10:00:00.5+05:30" }, { sent_at: "2027-01-05T10:00:00.000001+05:30" }],
  ];
  it.each(cases)("%s decides by itself", (name, r, a, b) => {
    const e = run([person("A", { class_12: 80, ...a }), person("B", { class_12: 80, ...b })], r);
    expect(order(e)).toEqual(["B", "A"]);
    expect([of(e, "B").tied_by, of(e, "A").tied_by]).toEqual([null, name]);
  });

  it("falls to the application number, compared by code unit and not by locale", () => {
    // By code unit "B" (0x42) is before "a" (0x61); a locale sort would say otherwise.
    const e = run([person("a1", { class_12: 80 }), person("B1", { class_12: 80 })]);
    expect(order(e)).toEqual(["B1", "a1"]);
    expect(of(e, "a1").tied_by).toBe("application_number");
  });

  it("puts a missing value after a present one", () => {
    const e = run([person("A", { class_12: 80 }), person("B", { class_12: 80, class_10: 1 })], rules({ tie_breaks: ["class_10"] }));
    expect(order(e)).toEqual(["B", "A"]);
    expect(of(e, "A").tied_by).toBe("class_10");
  });

  it("takes the rules in order: the first equal, the second decides", () => {
    const e = run(
      [person("A", { class_12: 80, class_10: 70, born: "2005-01-01" }), person("B", { class_12: 80, class_10: 70, born: "2004-01-01" })],
      rules({ tie_breaks: ["class_10", "older"] }),
    );
    expect(order(e)).toEqual(["B", "A"]);
    expect(of(e, "A").tied_by).toBe("older");
  });

  it("says no tie rule when the scores differ", () => {
    const e = run([person("A", { class_12: 81 }), person("B", { class_12: 80 })], rules({ tie_breaks: ["older"] }));
    expect(e.map((x) => x.tied_by)).toEqual([null, null]);
  });
});

describe("left out", () => {
  const all = rules({ weights: { class_10: 25, class_12: 25, degree: 25, entrance: 25 }, entrance_out_of: 800 });
  const full = { class_10: 50, class_12: 50, degree: 50, entrance: 400 };

  it.each([
    ["no_class_10", { class_10: null }], ["no_class_12", { class_12: null }], ["no_degree", { degree: null }], ["no_entrance", { entrance: null }],
    ["entrance_above_max", { entrance: 800.0001 }],
  ] as const)("%s, and not scored as zero", (reason, o) => {
    const e = run([person("A", { ...full, ...o })], all);
    expect(of(e, "A")).toMatchObject({ left_out: reason, score: null, rank_overall: null, rank_category: null, seat_matrix_id: null, tied_by: null });
  });

  it("keeps the entrance score at the highest possible in", () => {
    // 25 x 50/100 x 3 + 25 x 800/800 = 37.5 + 25 = 62.5
    expect(of(run([person("A", { ...full, entrance: 800 })], all), "A")).toMatchObject({ left_out: null, score: 62.5 });
  });

  it("checks the highest possible also when the entrance score only breaks ties", () => {
    const e = run([person("A", { class_12: 50, entrance: 801 })], rules({ tie_breaks: ["entrance"], entrance_out_of: 800 }));
    expect(of(e, "A").left_out).toBe("entrance_above_max");
  });

  it("puts them after the ranked, by application number, and they take no seat", () => {
    const e = run([person("C"), person("B", { class_12: 50 }), person("A")], rules(), [cell("gen", "none", 3)]);
    expect(e.map((x) => [x.application_id, x.rank_overall, x.seat_matrix_id])).toEqual([["id-B", 1, "gen-none"], ["id-A", null, null], ["id-C", null, null]]);
  });
});

describe("category ranks", () => {
  it("counts each category on its own, over twelve people and four categories", () => {
    // Marks fall by one from P01 to P12, so the overall rank is the number itself.
    const cats: Category[] = ["gen", "sc", "gen", "st", "obc_ncl", "sc", "gen", "obc_ncl", "st", "sc", "gen", "obc_ncl"];
    const e = run(cats.map((category, i) => person(`P${String(i + 1).padStart(2, "0")}`, { category, class_12: 99 - i })));
    expect(e.map((x) => x.rank_overall)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    // gen: P01 P03 P07 P11; sc: P02 P06 P10; st: P04 P09; obc: P05 P08 P12
    expect(e.map((x) => x.rank_category)).toEqual([1, 1, 2, 1, 1, 2, 3, 2, 2, 3, 4, 3]);
    expect(e.map((x) => x.category)).toEqual(cats);
  });
});

/** People ranked in the order given: the first has the most marks. */
const ranked = (...list: [string, Category?, Horizontal[]?][]): MeritApplicant[] =>
  list.map(([no, category = "gen", horizontals = []], i) => person(no, { category, horizontals, class_12: 99 - i }));

describe("seats", () => {
  it("gives a reserved person a general seat by rank and frees the reserved seat for the next", () => {
    const e = run(ranked(["A", "sc"], ["B"], ["C", "sc"]), rules(), [cell("gen", "none", 2), cell("sc", "none", 1)]);
    expect(seats(e)).toEqual(["A:gen-none", "B:gen-none", "C:sc-none"]);
  });

  it("fills women and disability seats by rank, and a woman ranked high counts in the women seat first", () => {
    const cells = [cell("gen", "none", 1), cell("gen", "women", 1), cell("gen", "pwd", 1)];
    const e = run(ranked(["W1", "gen", ["women"]], ["M1"], ["D1", "gen", ["pwd"]], ["W2", "gen", ["women"]], ["D2", "gen", ["pwd"]]), rules(), cells);
    expect(seats(e)).toEqual(["D1:gen-pwd", "M1:gen-none", "W1:gen-women"]);
  });

  it("tries a person with two attributes in the disability seat, then the women seat, then the ordinary one", () => {
    const cells = [cell("gen", "none", 1), cell("gen", "women", 1), cell("gen", "pwd", 1)];
    const e = run(ranked(["A", "gen", ["women", "pwd"]], ["B", "gen", ["pwd", "women"]], ["C", "gen", ["women", "pwd"]]), rules(), cells);
    expect(seats(e)).toEqual(["A:gen-pwd", "B:gen-women", "C:gen-none"]);
  });

  it("leaves a category with no seat of its own to the general seats only", () => {
    const e = run(ranked(["A"], ["B", "st"], ["C", "st"]), rules(), [cell("gen", "none", 2)]);
    expect(seats(e)).toEqual(["A:gen-none", "B:gen-none"]);
    expect(of(e, "C").seat_matrix_id).toBeNull();
  });

  it("leaves seats empty when there are more seats than people", () => {
    const e = run(ranked(["A"], ["B", "sc"]), rules(), [cell("gen", "none", 5), cell("sc", "none", 5)]);
    expect(seats(e)).toEqual(["A:gen-none", "B:gen-none"]);
  });
});

describe("conversions", () => {
  const convert = (...conversions: Rules["conversions"]) => rules({ conversions });

  it("leaves seats empty when the college writes none", () => {
    const e = run(ranked(["A", "sc"], ["B", "sc"]), convert(), [cell("sc", "none", 1), cell("st", "none", 3)]);
    expect(seats(e)).toEqual(["A:sc-none"]);
  });

  it("gives untaken ST seats to SC, and a converted seat keeps its own cell", () => {
    const e = run(ranked(["A", "sc"], ["B", "sc"], ["C"]), convert({ from: "st", to: "sc" }), [cell("sc", "none", 1), cell("st", "none", 1)]);
    expect(seats(e)).toEqual(["A:sc-none", "B:st-none"]);
  });

  it("gives untaken women seats to the ordinary seats of the same category", () => {
    const e = run(ranked(["M1"], ["M2", "sc"], ["M3", "sc"]), convert({ from: "women", to: "same" }), [cell("gen", "women", 1), cell("sc", "women", 1), cell("sc", "none", 0)]);
    // The general women seat goes to the general ordinary seats and M1 takes it; the SC one goes to SC's ordinary seats.
    expect(seats(e)).toEqual(["M1:gen-women", "M2:sc-women"]);
  });

  it("works everything out again until no EWS seat is left over", () => {
    // Without the rule: G1 takes the general seat, E1 and E2 two EWS seats, one EWS seat is empty. Moved to general, E1 takes it
    // there and frees an EWS seat; moved again, E2 takes it and frees another; moved again, G2 takes the last.
    const e = run(ranked(["G1"], ["E1", "ews"], ["E2", "ews"], ["G2"]), convert({ from: "ews", to: "gen" }), [cell("gen", "none", 1), cell("ews", "none", 3)]);
    expect(seats(e)).toEqual(["E1:ews-none", "E2:ews-none", "G1:gen-none", "G2:ews-none"]);
  });

  it("follows a chain of two, in the order written", () => {
    const e = run(ranked(["A"], ["B"]), convert({ from: "st", to: "sc" }, { from: "sc", to: "gen" }), [cell("sc", "none", 1), cell("st", "none", 1)]);
    expect(seats(e)).toEqual(["A:sc-none", "B:st-none"]);
    // The other way round the ST seat reaches SC after SC has already been converted, and stays there.
    // The other way round the ST seat reaches SC after SC has been converted: the list is gone through again and it moves on.
    const back = run(ranked(["A"], ["B"]), convert({ from: "sc", to: "gen" }, { from: "st", to: "sc" }), [cell("sc", "none", 1), cell("st", "none", 1)]);
    expect(seats(back)).toEqual(["A:sc-none", "B:st-none"]);
  });

  it("sends an ST seat through SC to general when nobody of ST or SC waits", () => {
    const e = run(ranked(["G1"], ["G2"]), convert({ from: "st", to: "sc" }, { from: "sc", to: "gen" }), [cell("st", "none", 1)]);
    expect(seats(e)).toEqual(["G1:st-none"]);
  });

  it("keeps a category's seat while one of its own people waits", () => {
    // One ST seat for women, no ST woman, an ST man without a seat.
    const people = ranked(["A", "sc"], ["B", "st"]);
    const cells = [cell("st", "women", 1)];
    expect(seats(run(people, convert({ from: "st", to: "sc" }), cells))).toEqual([]);
    // Women to the ordinary seats first: the ST man takes it.
    expect(seats(run(people, convert({ from: "women", to: "same" }, { from: "st", to: "sc" }), cells))).toEqual(["B:st-women"]);
  });

  it("does not strand a seat that a later conversion frees", () => {
    // The EWS seat goes to general, S moves up into it and frees the ST seat, which then goes to SC for C.
    const e = run(ranked(["G"], ["S", "st"], ["C", "sc"]), convert({ from: "st", to: "sc" }, { from: "ews", to: "gen" }), [cell("gen", "none", 1), cell("ews", "none", 1), cell("st", "none", 1)]);
    expect(seats(e)).toEqual(["C:st-none", "G:gen-none", "S:ews-none"]);
  });

  it("ends when two categories hand their seats to each other and nobody can take them", () => {
    const e = run(ranked(["A"]), convert({ from: "st", to: "sc" }, { from: "sc", to: "st" }), [cell("st", "none", 1), cell("sc", "none", 1)]);
    expect(seats(e)).toEqual([]);
    // And when one of the two does have somebody, they get both seats' worth of people in.
    const some = run(ranked(["A", "st"], ["B", "st"]), convert({ from: "st", to: "sc" }, { from: "sc", to: "st" }), [cell("st", "none", 1), cell("sc", "none", 1)]);
    expect(seats(some)).toEqual(["A:st-none", "B:sc-none"]);
  });
});

// A small seeded generator (mulberry32): the tests use no Math.random.
const rng = (seed: number): (() => number) => {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const CATS: Category[] = ["gen", "ews", "obc_ncl", "sc", "st"];
const ATTRS: Horizontal[] = ["pwd", "women", "defence"];
const MIXED = rules({
  weights: { class_12: 40, entrance: 60 }, entrance_out_of: 800, tie_breaks: ["class_12", "older", "applied_first"],
  conversions: [{ from: "women", to: "same" }, { from: "st", to: "sc" }, { from: "ews", to: "gen" }],
});

function generate(r: () => number, people: number, seatsEach: number): { applicants: MeritApplicant[]; cells: MeritCell[] } {
  const int = (n: number) => Math.floor(r() * n);
  const applicants = Array.from({ length: people }, (_, i) =>
    person(`N${String(i).padStart(5, "0")}`, {
      category: CATS[int(5)] as Category, horizontals: ATTRS.filter(() => r() < 0.2),
      class_12: r() < 0.03 ? null : 60 + int(5), entrance: 600 + int(6), born: `200${int(3)}-01-01`, sent_at: `2027-01-0${1 + int(3)}T00:00:00+05:30`,
    }),
  );
  const cells = CATS.flatMap((c) => (["none", ...ATTRS] as const).filter(() => r() < 0.7).map((h) => cell(c, h, int(seatsEach))));
  return { applicants, cells };
}

const shuffle = <T>(list: T[], r: () => number): T[] => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j] as T, a[i] as T];
  }
  return a;
};

describe("the whole", () => {
  it("gives byte-identical output for the same input shuffled fifty ways", () => {
    const r = rng(7);
    const { applicants, cells } = generate(r, 200, 8);
    const first = JSON.stringify(rankMerit({ rules: MIXED, cells, applicants }));
    for (let i = 0; i < 50; i++) expect(JSON.stringify(rankMerit({ rules: MIXED, cells: shuffle(cells, r), applicants: shuffle(applicants, r) }))).toBe(first);
  });

  it("never overfills a cell, seats nobody twice and ranks 1 to n, on 300 made-up inputs", () => {
    const r = rng(11);
    for (let i = 0; i < 300; i++) {
      const { applicants, cells } = generate(r, Math.floor(r() * 40), 5);
      const e = run(applicants, MIXED, cells);
      expect(e.length).toBe(applicants.length);
      expect(new Set(e.map((x) => x.application_id)).size).toBe(applicants.length);
      const ranks = e.flatMap((x) => (x.rank_overall === null ? [] : [x.rank_overall]));
      expect(ranks).toEqual(ranks.map((_, k) => k + 1));
      for (const c of cells) expect(e.filter((x) => x.seat_matrix_id === c.id).length).toBeLessThanOrEqual(c.sanctioned);
    }
  });

  it("leaves no converted seat empty while somebody the written rules let in waits, on 300 made-up inputs", () => {
    const r = rng(13);
    for (const conversions of [MIXED.conversions, [...MIXED.conversions].reverse()]) {
      for (let i = 0; i < 300; i++) {
        const { applicants, cells } = generate(r, Math.floor(r() * 40), 5);
        const e = run(applicants, { ...MIXED, conversions }, cells);
        const waiting = applicants.filter((a) => e.some((x) => x.application_id === a.application_id && x.rank_overall !== null && x.seat_matrix_id === null));
        const waits = (c: Category) => (c === "gen" ? waiting.length > 0 : waiting.some((a) => a.category === c));
        for (const c of cells) {
          if (e.filter((x) => x.seat_matrix_id === c.id).length === c.sanctioned) continue;
          // women to same: the seat is an ordinary one of its category.
          if (c.horizontal === "women") expect(waits(c.category), c.id).toBe(false);
          // ews to gen and st to sc: only once nobody of the seat's own category waits.
          if (c.category === "ews" && !waits("ews")) expect(waiting.length, c.id).toBe(0);
          if (c.category === "st" && !waits("st")) expect(waits("sc"), c.id).toBe(false);
        }
      }
    }
  });

  it("handles 5,000 applicants, 500 seats and three conversions", () => {
    const { applicants } = generate(rng(3), 5000, 5);
    const cells = CATS.flatMap((c) => (["none", ...ATTRS] as const).map((h) => cell(c, h, 25)));
    const started = performance.now();
    const e = run(applicants, MIXED, cells);
    console.log(`merit engine, 5000 applicants and 500 seats: ${Math.round(performance.now() - started)} ms`);
    expect(e.length).toBe(5000);
    expect(e.filter((x) => x.seat_matrix_id).length).toBeGreaterThan(400);
  });

  it("handles 5,000 applicants when the conversions free one seat at a time", () => {
    // One general seat and 250 EWS seats for 249 EWS people ranked right after the first person: each round of the rule moves the
    // EWS seat just freed to general, so there are about 250 rounds. The ST and SC seats have nobody and move twice.
    const applicants = Array.from({ length: 5000 }, (_, i) =>
      person(`N${String(i).padStart(5, "0")}`, { category: i >= 1 && i < 250 ? "ews" : "gen", class_12: ((100_000 - i * 10) / 1000).toFixed(3) }),
    );
    const cells = [cell("gen", "none", 1), cell("ews", "none", 250), cell("st", "none", 100), cell("sc", "none", 149)];
    const r = rules({ conversions: [{ from: "ews", to: "gen" }, { from: "st", to: "sc" }, { from: "sc", to: "gen" }] });
    const started = performance.now();
    const e = run(applicants, r, cells);
    console.log(`merit engine, 5000 applicants, 500 seats, one seat freed a round: ${Math.round(performance.now() - started)} ms`);
    // Every seat of the four cells is taken in the end.
    expect(e.filter((x) => x.seat_matrix_id).length).toBe(500);
    expect(e.filter((x) => x.seat_matrix_id === "ews-none").length).toBe(250);
  });
});
