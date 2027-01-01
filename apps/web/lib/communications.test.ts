import { describe, expect, it } from "vitest";
import { failureLines, isEmpty, minutesText, parseRange, percent, type CommsData } from "./communications-api";
import { COMMS_PAIRS } from "./communications-copy";

const now = new Date("2027-01-01T12:00:00Z"); // 5:30 pm in India

describe("the share of a whole", () => {
  it("is null with nothing to share, so the page says Nothing sent and never 0%", () => {
    expect(percent(0, 0)).toBeNull();
  });
  it("never rounds a part of the whole up to all of it, or down to none", () => {
    expect(percent(199, 200)).toBe(99);
    expect(percent(1, 1000)).toBe(1);
    expect(percent(200, 200)).toBe(100);
    expect(percent(0, 200)).toBe(0);
    expect(percent(46, 50)).toBe(92);
  });
});

describe("the range", () => {
  it("reads the links, with 30 days when none or an unknown one is asked for", () => {
    expect(parseRange({}, now)).toMatchObject({ preset: 30, from: "2026-12-03", to: "2027-01-01", bad: false });
    expect(parseRange({ days: "1" }, now)).toMatchObject({ preset: 1, from: "2027-01-01", to: "2027-01-01" });
    expect(parseRange({ days: "7" }, now)).toMatchObject({ preset: 7, from: "2026-12-26" });
    expect(parseRange({ days: "90" }, now)).toMatchObject({ preset: 90, from: "2026-10-04" });
    expect(parseRange({ days: "31" }, now)).toMatchObject({ preset: 30 });
  });
  it("takes two real dates of one's own, and leaves their order and length to the database", () => {
    expect(parseRange({ from: "2026-11-01", to: "2026-11-30" }, now)).toEqual({ preset: null, from: "2026-11-01", to: "2026-11-30", bad: false });
    expect(parseRange({ from: "2026-11-30", to: "2026-11-01" }, now)).toMatchObject({ preset: null, bad: false });
  });
  it("calls a missing or impossible date wrong", () => {
    for (const q of [{ from: "2026-11-01" }, { to: "2026-11-01" }, { from: "2026-02-30", to: "2026-03-01" }, { from: "<x>", to: "2026-03-01" }]) expect(parseRange(q, now).bad, JSON.stringify(q)).toBe(true);
    expect(parseRange({ from: "", to: "" }, now)).toMatchObject({ preset: 30, bad: false });
  });
});

describe("why messages failed", () => {
  const said = (lang: "en" | "hi", f: [string, number][], failed: number) => failureLines(lang, f.map(([code, n]) => ({ code, n })), failed).map((l) => `${l.words}: ${l.n}`);

  it("adds up to Failed: the database names only three codes, and the rest is one last line", () => {
    expect(said("en", [["lease_expired", 30], ["send_error", 15], ["131026", 5]], 50)).toEqual(["It was not confirmed as sent: 30", "The system could not send it: 15", "Other reasons: 5"]);
    expect(said("en", [["dlt_rejected", 4], ["unknown", 3], ["no_contact", 2]], 12)).toEqual(["The operator refused the text: 4", "The contact changed or is missing: 2", "Other reasons: 6"]);
    expect(said("en", [["dlt_rejected", 4]], 4)).toEqual(["The operator refused the text: 4"]);
  });

  it("keeps Other last even when it is the largest, and lets it stand alone when no code has words of its own", () => {
    expect(said("en", [["dlt_rejected", 1]], 40)).toEqual(["The operator refused the text: 1", "Other reasons: 39"]);
    expect(said("en", [["unknown", 2], ["131026", 1]], 3)).toEqual(["Other reasons: 3"]);
    expect(said("hi", [["unknown", 2]], 3)).toEqual(["अन्य कारण: 3"]);
  });

  it("says words for the send loop's own codes, never a code", () => {
    for (const line of said("en", [["lease_expired", 3], ["send_error", 2], ["131026", 1]], 6)) expect(line.split(":")[0]).not.toMatch(/_|\d{3}/);
    expect(said("hi", [["lease_expired", 1]], 1)[0]).toMatch(/\p{Script=Devanagari}/u);
  });
});

describe("the reply time in words", () => {
  it("is minutes, then hours and minutes", () => {
    expect(minutesText("en", 45)).toBe("45 min");
    expect(minutesText("en", 0)).toBe("under a minute");
    expect(minutesText("en", 120)).toBe("2 h");
    expect(minutesText("en", 95)).toBe("1 h 35 min");
    expect(minutesText("hi", 95)).toBe("1 घंटा 35 मिनट");
    expect(minutesText("hi", 60)).toBe("1 घंटा");
    expect(minutesText("hi", 120)).toBe("2 घंटे");
  });
});

const none = { sent: 0, delivered: 0, read: 0, failed: 0, replied: 0, opt_outs: 0, template_refused: null };
const quiet = (over: Partial<typeof none> = {}, waiting = 0): CommsData =>
  ({
    granted: true, now: now.toISOString(), range: { from: "2027-01-01", to: "2027-01-01", days: 1 },
    channels: (["whatsapp", "sms", "email"] as const).map((channel) => ({ channel, current: { ...none, ...(channel === "sms" ? over : {}) }, previous: { ...none, sent: 9 }, top_failures: [] })),
    reply_time: { current: { answered: 0, waiting, median_minutes: null }, previous: { answered: 2, waiting: 0, median_minutes: 3 } },
  }) as CommsData;

describe("a period with no message", () => {
  it("is empty whatever the period before held, and not empty with a send, an opt-out or someone waiting", () => {
    expect(isEmpty(quiet())).toBe(true);
    expect(isEmpty(quiet({ sent: 1 }))).toBe(false);
    expect(isEmpty(quiet({ opt_outs: 1 }))).toBe(false);
    expect(isEmpty(quiet({}, 1))).toBe(false);
  });
});

describe("the Communications words", () => {
  const placeholders = (s: string): string[] => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1] as string).sort();
  it("every sentence is there in English and Hindi, with the same blanks, no long dash and no demo wording", () => {
    for (const [key, [en, hi]] of Object.entries(COMMS_PAIRS)) {
      expect(en.trim(), key).not.toBe("");
      expect(hi.trim(), key).not.toBe("");
      expect(placeholders(hi), key).toEqual(placeholders(en));
      expect(`${en}${hi}`, key).not.toMatch(/[\u2013\u2014]/);
      expect(en.toLowerCase(), key).not.toMatch(/\b(demo|synthetic|sample|dummy)\b/);
    }
  });
});
