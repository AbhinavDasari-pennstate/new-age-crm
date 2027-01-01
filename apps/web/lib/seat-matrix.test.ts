import { describe, expect, it } from "vitest";
import { boxAtFault, categoryTotals, closingDays, keptRules, keptSeats, openPairs, seatCells, type Programme } from "./seat-matrix";

const cell = (category: "gen" | "sc", horizontal: "none" | "women", sanctioned: number, filled?: number) => ({ id: `${category}-${horizontal}`, category, horizontal, sanctioned, ...(filled === undefined ? {} : { filled, remaining: sanctioned - filled }) });
const prog = (detail: boolean, cells: ReturnType<typeof cell>[]): Programme => ({ id: "p", name: { en: "P", hi: "P" }, can_manage: true, detail, total: 0, filled: 0, remaining: 0, quotas: [{ quota: "general", published_at: null, cells }] });

describe("seat matrix figures", () => {
  it("adds the quotas and horizontals of a category up, and gives no left where nothing is said about what is taken", () => {
    const two: Programme = { ...prog(true, [cell("gen", "none", 5, 2), cell("gen", "women", 3, 3)]), quotas: [{ quota: "general", published_at: null, cells: [cell("gen", "none", 5, 2), cell("gen", "women", 3, 3)] }, { quota: "nri", published_at: null, cells: [cell("gen", "none", 1, 0)] }] };
    expect(categoryTotals(two).gen).toEqual({ seats: 9, left: 4 });
    expect(categoryTotals(two).sc).toEqual({ seats: 0, left: 0 });
    expect(categoryTotals(prog(false, [cell("gen", "none", 5)])).gen).toEqual({ seats: 5, left: null });
  });

  it("counts programme and category pairs with seats left, only within five days of the closing date", () => {
    const programmes = [prog(true, [cell("gen", "none", 5, 2), cell("sc", "none", 1, 1)]), prog(false, [cell("gen", "none", 5)])];
    const now = new Date("2027-06-25T10:00:00+05:30");
    expect(openPairs(programmes, "2027-06-30", now)).toBe(1);
    expect(openPairs(programmes, "2027-07-01", now)).toBe(0);
    expect(openPairs(programmes, "2027-06-24", now)).toBe(0);
    expect(openPairs(programmes, null, now)).toBe(0);
    expect(closingDays("2027-06-25", now)).toBe(0);
  });

  it("reads the posted seats, all twenty of a quota, and refuses what is not a count", () => {
    const form = new FormData();
    form.set("s_gen_none", "60");
    form.set("s_sc_women", " 4 ");
    const cells = seatCells(form)!;
    expect(cells).toHaveLength(20);
    expect(cells.find((c) => c.category === "gen" && c.horizontal === "none")).toMatchObject({ sanctioned: 60 });
    expect(cells.find((c) => c.category === "sc" && c.horizontal === "women")).toMatchObject({ sanctioned: 4 });
    expect(cells.find((c) => c.category === "st" && c.horizontal === "none")).toMatchObject({ sanctioned: 0 });
    for (const bad of ["ten", "-1", "1.5", "10001"]) {
      form.set("s_gen_none", bad);
      expect(seatCells(form), bad).toBeNull();
    }
  });

  it("gives back only the boxes whose number was changed since the page was opened", () => {
    const form = new FormData();
    const box = (field: string, typed: string, opened?: string) => {
      form.set(`s_${field}`, typed);
      if (opened !== undefined) form.set(`was_${field}`, opened);
    };
    // Every box the page draws carries what it was opened with, empty where nothing was saved.
    for (const c of ["gen", "ews", "obc_ncl", "sc", "st"]) for (const h of ["none", "pwd", "women", "defence"]) box(`${c}_${h}`, "", "");
    box("gen_none", "60", "60");
    box("obc_ncl_none", "10", "10");
    box("ews_none", "6", "5");
    box("sc_none", "", "4");
    box("st_none", "0", "");
    box("st_women", "2", "");
    expect(seatCells(form)).toEqual([
      { category: "ews", horizontal: "none", sanctioned: 6 },
      { category: "sc", horizontal: "none", sanctioned: 0 },
      { category: "st", horizontal: "women", sanctioned: 2 },
    ]);
    // A box that arrives without what it was opened with is sent.
    form.delete("was_gen_none");
    expect(seatCells(form)!.map((c) => `${c.category}_${c.horizontal}`)).toEqual(["gen_none", "ews_none", "sc_none", "st_women"]);
    // The numbers the page was opened with come back with a refused form, plain numbers only.
    form.set("was_gen_pwd", "free text");
    expect(keptSeats(form)).toMatchObject({ was_obc_ncl_none: "10", was_ews_none: "5" });
    expect(keptSeats(form)).not.toHaveProperty("was_gen_pwd");
  });

  it("gives a box that cannot be read its opening number back, so that the next press does not save it as no seats", () => {
    const form = new FormData();
    form.set("s_sc_none", "ten");
    form.set("was_sc_none", "5");
    form.set("s_st_none", "");
    form.set("was_st_none", "4");
    const again = new FormData();
    for (const [k, v] of Object.entries(keptSeats(form))) again.set(k, v);
    expect(again.get("s_sc_none")).toBe("5");
    // A box that was emptied on purpose stays empty.
    expect(again.get("s_st_none")).toBeNull();
  });

  it("marks the box at fault: below what is saved for one who reads no count, below what is taken for one who does", () => {
    const saved = cell("gen", "none", 12, 8);
    expect(["11", "8", "7", "", "12"].map((typed) => boxAtFault(false, typed, "12", saved))).toEqual([true, true, true, true, false]);
    expect(["11", "8", "7", "", "12"].map((typed) => boxAtFault(true, typed, "12", saved))).toEqual([false, false, true, true, false]);
    // A box the person did not touch was not sent, whatever was saved since; a box never saved has nothing to be below.
    expect(boxAtFault(false, "10", "10", saved)).toBe(false);
    expect(boxAtFault(false, "3", "", undefined)).toBe(false);
  });

  it("keeps only numbers and known codes from a refused form", () => {
    const form = new FormData();
    form.set("s_gen_none", "60");
    form.set("s_ews_none", "free text");
    form.set("weight_class_12", "50");
    form.set("weight_class_10", "<script>");
    form.set("entrance_out_of", "800");
    form.set("tie_1", "older");
    form.set("tie_2", "anything");
    form.set("from_1", "st");
    form.set("to_1", "sc");
    form.set("from_2", "women");
    form.set("to_2", "nonsense");
    expect(keptSeats(form)).toEqual({ s_gen_none: "60" });
    expect(keptRules(form)).toEqual({ weight_class_12: "50", entrance_out_of: "800", tie_1: "older", from_1: "st", to_1: "sc", from_2: "women" });
  });
});
