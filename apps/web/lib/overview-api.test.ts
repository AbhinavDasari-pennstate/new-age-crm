import { describe, expect, it } from "vitest";
import { istToday, parseDays, parseKind, parseTargetDays, rangeFor, share } from "./overview-api";

describe("the period of the Overview", () => {
  it("is India's today, whatever zone the server runs in: 20:00 UTC on 19 Dec is already 20 Dec in India", () => {
    expect(istToday(new Date("2026-12-19T20:00:00Z"))).toBe("2026-12-20");
    expect(istToday(new Date("2026-12-19T18:29:00Z"))).toBe("2026-12-19");
  });
  it("runs from today minus (days - 1) to today, so 7 days is seven days with today", () => {
    expect(rangeFor(7, new Date("2026-12-20T06:00:00Z"))).toEqual({ from: "2026-12-14", to: "2026-12-20" });
    expect(rangeFor(30, new Date("2026-12-20T06:00:00Z"))).toEqual({ from: "2026-11-21", to: "2026-12-20" });
  });
  it("crosses a year end", () => {
    expect(rangeFor(7, new Date("2027-01-03T06:00:00Z"))).toEqual({ from: "2026-12-28", to: "2027-01-03" });
  });
  it("takes only the three offered lengths, and 30 for anything else", () => {
    expect(parseDays("7")).toBe(7);
    expect(parseDays("90")).toBe(90);
    expect(parseDays("30")).toBe(30);
    expect(parseDays("1000")).toBe(30);
    expect(parseDays(undefined)).toBe(30);
    expect(parseDays("7; drop table")).toBe(30);
  });
});

describe("what a link may ask the list for", () => {
  it("accepts the eight figures and nothing else", () => {
    for (const k of ["leads", "verified", "contacted", "qualified", "unassigned", "untouched", "waiting", "stuck"]) expect(parseKind(k)).toBe(k);
    expect(parseKind("phone")).toBeNull();
    expect(parseKind(undefined)).toBeNull();
  });
});

describe("share", () => {
  it("is a whole-number percentage, and null when there is nothing to share", () => {
    expect(share(1, 3)).toBe(33);
    expect(share(2, 3)).toBe(67);
    expect(share(5, 5)).toBe(100);
    expect(share(0, 0)).toBeNull();
  });
});

describe("a stage's target days as typed in Stages and Rules", () => {
  it("blank is no target, a whole number from 1 to 365 is one, the rest is refused", () => {
    expect(parseTargetDays("")).toBeNull();
    expect(parseTargetDays("  ")).toBeNull();
    expect(parseTargetDays("2")).toBe(2);
    expect(parseTargetDays(" 365 ")).toBe(365);
    expect(parseTargetDays("0")).toBe("bad");
    expect(parseTargetDays("366")).toBe("bad");
    expect(parseTargetDays("2.5")).toBe("bad");
    expect(parseTargetDays("-1")).toBe("bad");
    expect(parseTargetDays("two")).toBe("bad");
    expect(parseTargetDays("1e2")).toBe("bad");
  });
});
