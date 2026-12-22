import { describe, expect, it } from "vitest";
import { drawn, shownKeys } from "./apply-fields";

const field = (key: string, when: [string, string][] = [], locked = false) => ({ key, locked, show_if: when.map(([f, value]) => ({ field: f, value })) });
const draw = (page: ReturnType<typeof field>[], values: Record<string, string>, all = page) =>
  drawn(page, shownKeys(all, (k) => values[k] ?? ""), (k) => values[k]).map((d) => [d.field.key, d.when ? "follows" : "settled", d.hidden]);

describe("what a page draws", () => {
  it("follows a condition on a box of the same page as it is typed", () => {
    const page = [field("support"), field("kind", [["support", "yes"]])];
    expect(draw(page, {})).toEqual([["support", "settled", false], ["kind", "follows", true]]);
    expect(draw(page, { support: "yes" })).toEqual([["support", "settled", false], ["kind", "follows", false]]);
  });

  it("settles a condition on another page at once", () => {
    const all = [field("quota"), field("passport", [["quota", "nri"]])];
    expect(draw(all.slice(1), { quota: "nri" }, all)).toEqual([["passport", "settled", false]]);
    expect(draw(all.slice(1), { quota: "general" }, all)).toEqual([]);
  });

  // A locked answer is read, not typed: it has no box for the script to follow, and a field that hangs on it must stay.
  it("settles a condition on a locked field of the same page", () => {
    const page = [field("support", [], true), field("kind", [["support", "yes"]])];
    expect(draw(page, { support: "yes" })).toEqual([["support", "settled", false], ["kind", "settled", false]]);
    expect(draw(page, { support: "no" })).toEqual([["support", "settled", false]]);
  });

  it("leaves out a locked field that is not asked", () => {
    const page = [field("support"), field("kind", [["support", "yes"]], true)];
    expect(draw(page, { support: "no", kind: "Low vision" })).toEqual([["support", "settled", false]]);
  });
});
