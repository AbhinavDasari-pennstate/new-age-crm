import { describe, expect, it } from "vitest";
import { formatElapsed, minutesLeft, nextClock, overdueClocks, owedWithoutDelay, type Clock } from "./clocks";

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

  it("writes a span in Hindi in the same two units: दिन, घंटे, मिनट", () => {
    expect(formatElapsed(0, "hi")).toBe("0 मिनट");
    expect(formatElapsed(45, "hi")).toBe("45 मिनट");
    expect(formatElapsed(60, "hi")).toBe("1 घंटा");
    expect(formatElapsed(65, "hi")).toBe("1 घंटा 5 मिनट");
    expect(formatElapsed(1440, "hi")).toBe("1 दिन");
    expect(formatElapsed(1440 + 125, "hi")).toBe("1 दिन 2 घंटे");
  });

  it("keeps the singular Hindi hour up to 119 minutes", () => {
    expect(formatElapsed(119, "hi")).toBe("1 घंटा 59 मिनट");
    expect(formatElapsed(60, "hi", true)).toBe("1 घंटे");
  });

  it("counts the minutes left to a deadline, negative once it has passed", () => {
    expect(minutesLeft(clock({}), new Date("2030-03-13T05:00:00Z"))).toBe(60);
    expect(minutesLeft(clock({}), new Date("2030-03-13T06:30:00Z"))).toBe(-30);
  });

  it("has no minutes left for a clock with no deadline or one already met", () => {
    expect(minutesLeft(clock({ due_at: null, rule: "without_delay", state: "open_no_deadline" }), new Date())).toBeNull();
    expect(minutesLeft(clock({ sent_at: "2030-03-13T04:00:00Z", state: "sent_on_time" }), new Date())).toBeNull();
  });

  it("lists only overdue clocks, oldest due first, with minutes past due", () => {
    const college = clock({ to: "college", state: "overdue", due_at: "2030-03-13T02:00:00Z" });
    const cert = clock({ state: "overdue" });
    const cs = [cert, college, clock({ state: "open" }), clock({ state: "open_no_deadline" }), clock({ state: "sent_late" })];
    expect(overdueClocks(cs, new Date("2030-03-13T08:01:00Z"))).toEqual([{ clock: college, minutes: 361 }, { clock: cert, minutes: 121 }]);
  });
});

describe("what is next on an incident", () => {
  const NOW = new Date("2030-03-13T01:30:00Z");
  const five = (over: Partial<Record<Clock["to"], Partial<Clock>>> = {}): Clock[] => [
    clock({ to: "college", rule: "contract", due_at: "2030-03-13T02:00:00Z", ...over.college }),
    clock({ to: "cert_in", due_at: "2030-03-13T06:00:00Z", ...over.cert_in }),
    clock({ to: "board_initial", rule: "without_delay", due_at: null, state: "open_no_deadline", ...over.board_initial }),
    clock({ to: "board_report", rule: "board_72h", due_at: "2030-03-16T00:00:00Z", ...over.board_report }),
    clock({ to: "principals", rule: "without_delay", due_at: null, state: "open_no_deadline", ...over.principals }),
  ];

  it("is the first clock past its time, else the open one due soonest, in minutes", () => {
    expect(nextClock(five(), NOW)).toEqual({ clock: expect.objectContaining({ to: "college" }), overdue: false, minutes: 30 });
    const late = five({ college: { state: "overdue" } });
    expect(nextClock(late, new Date("2030-03-13T02:20:00Z"))).toEqual({ clock: expect.objectContaining({ to: "college" }), overdue: true, minutes: 20 });
    expect(nextClock(five({ college: { sent_at: "2030-03-13T01:00:00Z", state: "sent_on_time" } }), NOW)?.clock.to).toBe("cert_in");
  });

  it("is nothing when every clock with a deadline is met, and the without-delay duties are listed on their own", () => {
    const done = five({ college: { sent_at: "x", state: "sent_on_time" }, cert_in: { sent_at: "x", state: "sent_on_time" }, board_report: { sent_at: "x", state: "sent_on_time" } });
    expect(nextClock(done, NOW)).toBeNull();
    expect(owedWithoutDelay(done).map((c) => c.to)).toEqual(["board_initial", "principals"]);
    expect(owedWithoutDelay(five({ board_initial: { sent_at: "x", state: "sent" } })).map((c) => c.to)).toEqual(["principals"]);
  });
});
