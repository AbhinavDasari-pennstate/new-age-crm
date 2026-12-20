import { describe, expect, it } from "vitest";
import { formatElapsed, minutesLeft, overdueClocks, type Clock } from "./clocks";

const clock = (over: Partial<Clock>): Clock => ({ to: "cert_in", rule: "cert_in_6h", due_at: "2030-03-13T06:00:00Z", sent_at: null, state: "open", minutes_to_send: null, elapsed_minutes: 0, ...over });

describe("reading the clocks", () => {
  it("writes a span in the two largest units", () => {
    expect(formatElapsed(0)).toBe("0 min");
    expect(formatElapsed(45)).toBe("45 min");
    expect(formatElapsed(60)).toBe("1 h");
    expect(formatElapsed(65)).toBe("1 h 5 min");
    expect(formatElapsed(1440)).toBe("1 d");
    expect(formatElapsed(1440 + 125)).toBe("1 d 2 h");
    expect(formatElapsed(-5)).toBe("0 min");
  });

  it("counts the minutes left to a deadline, negative once it has passed", () => {
    expect(minutesLeft(clock({}), new Date("2030-03-13T05:00:00Z"))).toBe(60);
    expect(minutesLeft(clock({}), new Date("2030-03-13T06:30:00Z"))).toBe(-30);
  });

  it("has no minutes left for a clock with no deadline or one already met", () => {
    expect(minutesLeft(clock({ due_at: null, rule: "without_delay", state: "open_no_deadline" }), new Date())).toBeNull();
    expect(minutesLeft(clock({ sent_at: "2030-03-13T04:00:00Z", state: "sent_on_time" }), new Date())).toBeNull();
  });

  it("names the clocks that are overdue and no others", () => {
    const cs = [clock({ to: "college", state: "overdue" }), clock({ to: "cert_in", state: "open" }), clock({ to: "board_initial", state: "open_no_deadline" }), clock({ to: "board_report", state: "sent_late" })];
    expect(overdueClocks(cs).map((c) => c.to)).toEqual(["college"]);
  });
});
