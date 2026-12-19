import { describe, expect, it } from "vitest";
import { isAdultOn, parseDob } from "./age";

// The same cases as supabase/tests/database/is_adult.test.sql and the SQL rule in 20261218100500: adult when the date of
// birth is on or before the same day 18 years earlier, a 29 February counting as 28 February in a year without one.
describe("isAdultOn", () => {
  it.each([
    ["2000-01-01", "2018-01-01", true],
    ["2000-01-02", "2018-01-01", false],
    ["2000-01-01", "2017-12-31", false],
    ["2004-02-29", "2022-02-28", false],
    ["2004-02-29", "2022-03-01", true],
    ["2004-02-29", "2024-02-29", true],
    ["2006-12-19", "2024-12-19", true],
    ["2006-12-20", "2024-12-19", false],
    ["1990-05-05", "2026-12-19", true],
    ["2026-12-20", "2026-12-19", false],
  ])("dob %s on %s is adult: %s", (dob, on, adult) => {
    expect(isAdultOn(dob, on)).toBe(adult);
  });
});

describe("parseDob", () => {
  const today = new Date("2026-12-19T10:00:00Z");
  it("accepts a real date and returns it as ISO", () => {
    expect(parseDob("5", "3", "2001", today)).toBe("2001-03-05");
    expect(parseDob("05", "03", "2001", today)).toBe("2001-03-05");
  });
  it("accepts 29 February of a leap year and refuses it otherwise", () => {
    expect(parseDob("29", "2", "2004", today)).toBe("2004-02-29");
    expect(parseDob("29", "2", "2005", today)).toBeNull();
  });
  it.each([
    ["", "", ""],
    ["31", "4", "2001"],
    ["0", "1", "2001"],
    ["1", "13", "2001"],
    ["1", "1", "1899"],
    ["1", "1", "20"],
    ["a", "1", "2001"],
    ["1.5", "1", "2001"],
    ["20", "12", "2026"],
    ["1", "1", "2027"],
  ])("refuses day %s month %s year %s: blank, impossible, too old or in the future", (d, m, y) => {
    expect(parseDob(d, m, y, today)).toBeNull();
  });
  it("accepts today", () => {
    expect(parseDob("19", "12", "2026", today)).toBe("2026-12-19");
  });
});
