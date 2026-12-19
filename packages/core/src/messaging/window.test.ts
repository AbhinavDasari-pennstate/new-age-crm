import { describe, expect, it } from "vitest";
import { windowLeft, windowState, WINDOW_MS } from "./window";

// The 24 hour customer service window of WhatsApp. The database decides (app.reply_block_reason: strictly inside 24 hours); this is the
// same rule for the clock on the page, so the page never offers free text the database would refuse.
const LAST = "2027-03-01T10:00:00.000Z";
const at = (ms: number): number => Date.parse(LAST) + ms;

describe("windowState", () => {
  it("is open one millisecond before 24 hours", () => {
    const s = windowState(LAST, at(WINDOW_MS - 1));
    expect(s.open).toBe(true);
    expect(s.msLeft).toBe(1);
  });
  it("is closed at exactly 24 hours, as the database has it", () => {
    const s = windowState(LAST, at(WINDOW_MS));
    expect(s.open).toBe(false);
    expect(s.msLeft).toBe(0);
  });
  it("stays closed after, and never goes negative", () => {
    expect(windowState(LAST, at(WINDOW_MS + 5 * 3600_000))).toMatchObject({ open: false, msLeft: 0 });
  });
  it("reports when it closes", () => {
    expect(windowState(LAST, at(0)).closesAt.toISOString()).toBe("2027-03-02T10:00:00.000Z");
  });
  it("takes a Date or a number for now", () => {
    expect(windowState(new Date(LAST), new Date(at(1000))).open).toBe(true);
  });
  it("is closed when there is no inbound message to answer", () => {
    expect(windowState(null, at(0))).toMatchObject({ open: false, msLeft: 0 });
  });
});

describe("windowLeft", () => {
  it("splits the time left into whole hours and minutes, rounding the minutes up", () => {
    expect(windowLeft((3 * 60 + 12) * 60_000 - 1000)).toEqual({ hours: 3, minutes: 12 });
    expect(windowLeft(59 * 60_000 + 1)).toEqual({ hours: 1, minutes: 0 });
  });
  it("says nothing is left at zero", () => {
    expect(windowLeft(0)).toEqual({ hours: 0, minutes: 0 });
  });
});
