import { randomBytes } from "node:crypto";
import { createLogger } from "@newage/core/observability";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runSeatChecks, runSeatExpiry, startSeatJobs } from "./seats";

// The two seat jobs (R2-M9): holds run out every minute, the seat check runs at start and then once a day from 02:00 India time. Only counts
// reach the log (the real logger, which drops a field that is not on its list and counts how many it dropped).
const cfg = { baseUrl: "https://db.test", serviceKey: randomBytes(16).toString("hex") };
let lines: Record<string, unknown>[] = [];
const log = createLogger({ sink: (l) => void lines.push(JSON.parse(l)) });

type Pass = { released: number; promoted: number };
function database(passes: Pass[], breaks = 0) {
  const calls: { fn: string; body: unknown }[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const fn = String(input).split("/rpc/")[1]!;
    calls.push({ fn, body: JSON.parse(String(init!.body)) });
    return Response.json(fn === "svc_expire_holds" ? (passes.shift() ?? { released: 0, promoted: 0 }) : breaks);
  };
  return { fetch: fetcher, calls, count: (fn: string) => calls.filter((c) => c.fn === fn).length };
}

beforeEach(() => {
  lines = [];
  vi.useFakeTimers();
  // 01:00 India time on 2 July.
  vi.setSystemTime(new Date("2027-07-01T19:30:00Z"));
});
afterEach(() => void vi.useRealTimers());

describe("runSeatExpiry", () => {
  it("runs until a pass releases and promotes nothing, adding up the counts", async () => {
    const db = database([{ released: 200, promoted: 0 }, { released: 0, promoted: 2 }]);
    expect(await runSeatExpiry({ ...cfg, fetch: db.fetch })).toEqual({ released: 200, promoted: 2 });
    expect(db.count("svc_expire_holds")).toBe(3);
  });

  it("stops after twenty passes", async () => {
    const db = database(Array.from({ length: 50 }, () => ({ released: 1, promoted: 0 })));
    expect(await runSeatExpiry({ ...cfg, fetch: db.fetch })).toEqual({ released: 20, promoted: 0 });
    expect(db.count("svc_expire_holds")).toBe(20);
  });
});

describe("runSeatChecks", () => {
  it("answers the number of breaks still open", async () => {
    const db = database([], 3);
    expect(await runSeatChecks({ ...cfg, fetch: db.fetch })).toBe(3);
  });
});

describe("the seat jobs", () => {
  it("expires at start and every minute, and checks at start and once a day from 02:00 India time", async () => {
    const db = database([]);
    const jobs = startSeatJobs({ ...cfg, fetch: db.fetch, log });
    await vi.advanceTimersByTimeAsync(0);
    expect(db.count("svc_expire_holds")).toBe(1);
    expect(db.count("svc_check_seats")).toBe(1);
    // 01:59 India time: still the night before.
    await vi.advanceTimersByTimeAsync(59 * 60_000);
    expect(db.count("svc_expire_holds")).toBe(60);
    expect(db.count("svc_check_seats")).toBe(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(db.count("svc_check_seats")).toBe(2);
    // Not again until 02:00 the next night.
    await vi.advanceTimersByTimeAsync(24 * 3_600_000 - 60_000);
    expect(db.count("svc_check_seats")).toBe(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(db.count("svc_check_seats")).toBe(3);
    jobs.stop();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(db.count("svc_expire_holds")).toBe(1501);
    expect(lines).toEqual([]);
  });

  it("logs counts only, and a failure without its words, and tries the check again the next minute", async () => {
    const db = database([{ released: 2, promoted: 1 }], 4);
    let failing = 1;
    const fetcher: typeof fetch = async (input, init) => {
      if (String(input).endsWith("svc_check_seats") && failing-- > 0) throw new Error("secret detail");
      return db.fetch(input, init);
    };
    const jobs = startSeatJobs({ ...cfg, fetch: fetcher, log });
    await vi.advanceTimersByTimeAsync(0);
    expect(lines.find((l) => l.event === "seats.released")).toMatchObject({ count: 2 });
    expect(lines.find((l) => l.event === "seats.promoted")).toMatchObject({ count: 1 });
    expect(lines.some((l) => l.event === "seats.check_failed")).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    jobs.stop();
    expect(lines.find((l) => l.event === "seats.breaks")).toMatchObject({ count: 4 });
    expect(JSON.stringify(lines)).not.toContain("secret detail");
    expect(lines.every((l) => l.dropped === undefined)).toBe(true);
  });

  it("logs an expiry failure", async () => {
    const jobs = startSeatJobs({ ...cfg, fetch: async () => Promise.reject(new Error("secret detail")), log });
    await vi.advanceTimersByTimeAsync(0);
    jobs.stop();
    expect(lines.map((l) => l.event).sort()).toEqual(["seats.check_failed", "seats.expiry_failed"]);
    expect(JSON.stringify(lines)).not.toContain("secret detail");
  });
});
