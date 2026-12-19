import { describe, expect, it } from "vitest";
import { adultDob } from "./dob";

// The one gate of an import (blueprint 7.10, audit H1): a row is kept only when its cell proves an adult. Everything else,
// whatever the reason, is "no adult date of birth" and the row is dropped.
const TODAY = new Date("2026-12-19T06:00:00Z");

describe("adultDob", () => {
  it.each([
    ["2001-03-15", "2001-03-15"],
    ["15/03/2001", "2001-03-15"],
    ["15-03-2001", "2001-03-15"],
    ["15.03.2001", "2001-03-15"],
    ["5/3/2001", "2001-03-05"],
    ["15 Mar 2001", "2001-03-15"],
    ["15 March 2001", "2001-03-15"],
    ["  15/03/2001  ", "2001-03-15"],
    // An Excel date cell arrives as a day number (days since 1899-12-30).
    ["36965", "2001-03-15"],
    ["36965.0", "2001-03-15"],
  ])("reads %j as the adult date %s", (raw, iso) => {
    expect(adultDob(raw, TODAY)).toEqual({ adult: true, iso });
  });

  it("counts someone as an adult on their 18th birthday in India, not the day before", () => {
    expect(adultDob("19/12/2008", TODAY)).toEqual({ adult: true, iso: "2008-12-19" });
    expect(adultDob("20/12/2008", TODAY)).toEqual({ adult: false });
  });

  it.each([["" ], ["   "], ["n/a"], ["unknown"], ["01/13/2000"], ["31/02/2001"], ["01/02/03"], ["2001"], ["15/03/1850"], ["0"], ["999999"], ["12-12-12"]])(
    "does not take %j for an adult date of birth",
    (raw) => {
      expect(adultDob(raw, TODAY)).toEqual({ adult: false });
    },
  );

  // A sheet saved month first (a US Excel CSV) writes 1 December 2009 as 12/1/2009, which day first reads as 12 January 2009. When the day
  // and the month could be swapped, the row is kept only if both readings are adults, so the sheet's own order never lets a minor through.
  describe("a date whose day and month could be swapped", () => {
    const FAIR = new Date("2027-04-20T06:00:00Z");
    it.each(["12/1/2009", "5/3/2009", "9/2/2009", "07/03/2009", "12-1-2009", "12.1.2009"])("%j is dropped when either reading is under 18", (raw) => {
      expect(adultDob(raw, FAIR)).toEqual({ adult: false });
    });
    it("keeps the row, with the day first reading, when both readings are adults", () => {
      expect(adultDob("5/3/2001", FAIR)).toEqual({ adult: true, iso: "2001-03-05" });
      expect(adultDob("12/1/1990", FAIR)).toEqual({ adult: true, iso: "1990-01-12" });
    });
    it("takes a date that reads the same either way on its own", () => {
      expect(adultDob("4/4/2009", FAIR)).toEqual({ adult: true, iso: "2009-04-04" });
      expect(adultDob("5/5/2009", FAIR)).toEqual({ adult: false });
    });
    it("does not guess when only one reading is a date: a day over 12 stays day first", () => {
      expect(adultDob("25/1/2009", FAIR)).toEqual({ adult: true, iso: "2009-01-25" });
    });
  });

  it("gives no date at all for a minor, only the refusal", () => {
    const r = adultDob("05/05/2012", TODAY);
    expect(r).toEqual({ adult: false });
    expect(JSON.stringify(r)).not.toContain("2012");
  });

  it("treats a missing cell like a blank one", () => {
    expect(adultDob(undefined, TODAY)).toEqual({ adult: false });
  });
});
