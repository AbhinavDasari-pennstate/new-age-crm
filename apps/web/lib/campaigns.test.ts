import { describe, expect, it } from "vitest";
import { audienceTable, dateTime, filterLines, leftOutWords, stateLine, type FilterNames } from "./campaigns";

describe("the falling table", () => {
  const left = [{ code: "minor_marketing", n: 210 }, { code: "no_opt_in", n: 400 }, { code: "withdrawn", n: 135 }, { code: "same_contact", n: 0 }];

  it("falls line by line from the saved view to the audience, and the lines add up", () => {
    const t = audienceTable("en", 1240, left, "whatsapp");
    expect(t.map((r) => [r.label, r.left, r.stay])).toEqual([
      ["In the saved view", null, 1240],
      ["Under 18, or no date of birth", 210, 1030],
      ["No consent for WhatsApp marketing", 400, 630],
      ["Withdrew consent, or wrote STOP", 135, 495],
      ["Audience", null, 495],
    ]);
  });

  it("does not show a reason with 0, and a view that loses nobody has two lines", () => {
    expect(audienceTable("en", 3, [{ code: "same_contact", n: 0 }], "sms").map((r) => r.stay)).toEqual([3, 3]);
  });

  it("puts codes it has no words for together, so the lines still add up", () => {
    const t = audienceTable("en", 10, [{ code: "brand_new_code", n: 2 }, { code: "template_unregistered", n: 1 }], "sms");
    expect(t.map((r) => [r.label, r.left, r.stay])).toEqual([["In the saved view", null, 10], ["Other reasons", 3, 7], ["Audience", null, 7]]);
  });

  it("has words in Hindi too, and none for a code it does not know", () => {
    expect(leftOutWords("hi", "minor_marketing", "sms")).toMatch(/18/);
    expect(leftOutWords("en", "nonsense", "sms")).toBeNull();
  });
});

describe("the state in words", () => {
  const at = "2027-07-05T05:00:00+00:00"; // 10:30 in India
  const now = new Date("2027-07-04T00:00:00Z");
  const row = (state: "draft" | "sent" | "stopped", waiting: number | null, scheduled_at: string | null) => ({ state, waiting, scheduled_at });

  it("says draft, scheduled with the India date and time, leaving, sent and stopped", () => {
    expect(stateLine("en", row("draft", null, null), now)).toBe("Draft");
    expect(stateLine("en", row("sent", 120, at), now)).toBe("Scheduled for 5 Jul, 10:30\u00a0am");
    expect(stateLine("en", row("sent", 120, at), new Date("2027-07-05T06:00:00Z"))).toBe("120 waiting to leave");
    expect(stateLine("en", row("sent", 0, at), new Date("2027-07-05T06:00:00Z"))).toBe("Finished");
    // Nothing waits any more, so nothing is scheduled, whatever its time says.
    expect(stateLine("en", row("sent", 0, at), now)).toBe("Finished");
    expect(stateLine("en", row("stopped", 0, at), now)).toBe("Stopped");
  });

  it("claims neither that it was sent nor that it was not, when every message was refused", () => {
    const refused = { ...row("sent", 0, at), audience: 3, sent: 0, not_sent: [{ code: "dnd_not_configured", n: 3 }] };
    for (const lang of ["en", "hi"] as const) expect(stateLine(lang, refused, now)).toBe(lang === "en" ? "Finished" : "पूरा हुआ");
  });

  it("nor when the person it reached was erased since, and is not counted any more", () => {
    const gone = { ...row("sent", 0, at), audience: 1, sent: 0, not_sent: [] };
    for (const lang of ["en", "hi"] as const) expect(stateLine(lang, gone, now)).toBe(lang === "en" ? "Finished" : "पूरा हुआ");
  });

  it("writes a time one way, with am and pm kept on the line of their number", () => {
    expect(dateTime(at, "en")).toBe("5 Jul, 10:30\u00a0am");
    expect(dateTime(at, "hi")).not.toMatch(/ [ap]m/i);
  });

  it("says waiting to leave for a start a few seconds ahead: the database clock stamps Send now, and may run ahead of this one", () => {
    const start = new Date(at).getTime();
    expect(stateLine("en", row("sent", 4, at), new Date(start - 45_000))).toBe("4 waiting to leave");
    expect(stateLine("en", row("sent", 4, at), new Date(start - 120_000))).toBe("Scheduled for 5 Jul, 10:30\u00a0am");
  });
});

describe("what a saved view filters on", () => {
  const names: FilterNames = {
    stage: (c) => (c === "new" ? "New" : c),
    subReason: (c) => c,
    source: (c) => (c === "walk-in" ? "Walk-in" : c),
    programme: (id) => (id === "p1" ? "BSc Physics" : null),
    owner: () => null,
    team: () => null,
  };

  it("names every filter in words and never shows an id", () => {
    const lines = filterLines("en", { stage: "new", programme_id: "p1", owner_id: "3f9a1c2e-0000-4000-8000-000000000001", team_id: "3f9a1c2e-0000-4000-8000-000000000002", city: "Kochi", verified: "true", quick: "untouched" }, names);
    expect(lines).toEqual(["Stage: New", "Programme: BSc Physics", "Owner: one person", "Team: one team", "City: Kochi", "Phone verified: Yes", "No contact in 24 hours"]);
    expect(lines.join(" ")).not.toMatch(/3f9a1c2e/);
  });

  it("shows nobody as the owner, and dates as India days, the last day included", () => {
    // What parseFilters stores: the start of the India day, and the start of the day after the last one.
    expect(filterLines("en", { owner_id: "none", created_from: "2026-12-13T18:30:00.000Z", created_to: "2026-12-14T18:30:00.000Z" }, names)).toEqual(["Owner: Nobody yet", "Added from: 14 Dec 2026", "Added until: 14 Dec 2026"]);
  });

  it("is empty for a view with no filter", () => {
    expect(filterLines("en", {}, names)).toEqual([]);
  });
});
