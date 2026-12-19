import { describe, expect, it } from "vitest";
import { fmtDM, fmtDay } from "./dates";

describe("dates in the margin", () => {
  // 9 Dec 2026, 23:30 in India is already the 10th; 18:30 UTC on the 9th is 00:00 on the 10th. India time decides the day.
  it("gives day and month with no weekday, so a narrow margin does not wrap it", () => {
    expect(fmtDM("2026-12-09T10:00:00Z", "en")).toBe("9 Dec");
    expect(fmtDM("2026-12-09T19:00:00Z", "en")).toBe("10 Dec");
    expect(fmtDM("2026-12-09T10:00:00Z", "hi")).not.toMatch(/\b(Wed|Dec)\b/);
  });

  it("keeps the weekday where a page asks for it", () => {
    expect(fmtDay("2026-12-09T10:00:00Z", "en")).toMatch(/^Wed,? 9 Dec$/);
  });
});
