import { describe, expect, it } from "vitest";
import { homeState, marginScore, marksLine, notStored, rowsMatched, rowWords, scoreText, type HomeRow, type ListRow } from "./merit";

const row = (over: Partial<ListRow> = {}): ListRow => ({
  application_id: "a", application_number: "NA-1", first_name: "Asha", last_name: "Rao", category: "gen", rank_overall: 12, rank_category: 7, score: 82.38,
  parts: { class_12: "91.20", entrance: "612" }, tied_by: null, seat: { category: "gen", horizontal: "none" }, left_out: null, unproven: false, said: null, ...over,
});

describe("a figure", () => {
  it("is shown as it is, without closing zeros, up to 8 decimals and never with an exponent", () => {
    expect(scoreText(82.38)).toBe("82.38");
    expect(scoreText(99.1234567)).toBe("99.1234567");
    expect(scoreText(100)).toBe("100");
    expect(scoreText(0.00000001)).toBe("0.00000001");
  });
});

describe("what an import did not store", () => {
  it("is one sentence on how many, and one line for each reason with its rows", () => {
    const errors = [{ row: 10, reason: "not_found" as const }, { row: 11, reason: "no_score" as const }, { row: 14, reason: "no_score" as const }];
    expect(notStored({ counts: { not_found: 1, no_score: 32 }, errors }, "en")).toEqual({
      head: "Not stored: 33 rows. Row 1 is the headings.",
      lines: ["No applicant has this number: row 10.", "No score, or not a number: rows 11, 14 and 30 more."],
    });
    expect(notStored({ counts: { twice: 1 }, errors: [{ row: 3, reason: "twice" }] }, "en")?.head).toBe("Not stored: 1 row. Row 1 is the headings.");
    expect(notStored({ counts: {}, errors: [] }, "en")).toBeNull();
  });

  it("counts the rows that were matched, not the applications: one row can give two applications of a person their score", () => {
    expect(rowsMatched({ matched: 2, counts: { matched: 1 } })).toBe(1);
  });
});

describe("the words of a row", () => {
  it("shows two decimals in the margin, and the full score with the marks only where two decimals hide digits", () => {
    expect([marginScore(86.5), marginScore(72.03425925)]).toEqual(["86.50", "72.03"]);
    expect(rowWords(row({ score: 72.03425925 }), "en").marks).toBe("Score 72.03425925, Class 12: 91.20, entrance: 612");
    expect(rowWords(row({ score: 86.5 }), "en").marks).toBe("Class 12: 91.20, entrance: 612");
  });

  it("says the category and its rank, the seat, the marks used, and nothing else when there is nothing else", () => {
    expect(rowWords(row(), "en")).toEqual({ category: "General rank 7", seat: "General seat", marks: "Class 12: 91.20, entrance: 612", tie: null, said: null, leftOut: null });
    expect(rowWords(row({ category: "sc", rank_category: 1, seat: { category: "sc", horizontal: "none" } }), "en").seat).toBe("SC seat");
    expect(rowWords(row({ seat: { category: "gen", horizontal: "women" } }), "en").seat).toBe("General seat for women");
    expect(rowWords(row({ seat: null }), "en").seat).toBe("waiting");
    expect(marksLine({ entrance: "612", class_10: "80" }, "hi")).toBe("कक्षा 10: 80, प्रवेश परीक्षा: 612");
  });

  it("says when the seat is one that moved to them because nobody of its category was waiting", () => {
    expect(rowWords(row({ seat: { category: "st", horizontal: "none" } }), "en").seat).toBe("ST seat, moved under the rules because nobody of ST was waiting");
    expect(rowWords(row({ category: "sc", seat: { category: "sc", horizontal: "none" } }), "en").seat).toBe("SC seat");
    expect(rowWords(row({ category: "sc" }), "en").seat).toBe("General seat");
  });

  it("says why somebody with the same score stands below, what was claimed but not proven, and why somebody is not ranked", () => {
    expect(rowWords(row({ tied_by: "older" }), "en").tie).toBe("Same score as rank 11. Date of birth decided the order.");
    expect(rowWords(row({ said: "obc_ncl", unproven: true }), "en").said).toBe("Says OBC-NCL, certificate not verified, so counted as General");
    const out = rowWords(row({ rank_overall: null, rank_category: null, score: null, seat: null, left_out: "no_entrance" }), "en");
    expect(out).toMatchObject({ category: "General category", seat: null, leftOut: "Not ranked: no entrance score" });
  });
});

describe("where a list stands on the home page", () => {
  const base: HomeRow = { programme_id: "p", name: { en: "n", hi: "n" }, quota: "general", seats: 60, ready: 42, not_ready: 0, state: "none", generated_at: null, published_at: null, rule_version: 1, ranked: 0, seated: 0, waiting: 0 };
  it("is one line in words", () => {
    expect(homeState({ ...base, seats: 0 }, "en")).toBe("No seats set");
    expect(homeState({ ...base, rule_version: null }, "en")).toBe("No rules yet");
    expect(homeState(base, "en")).toBe("No list yet");
    expect(homeState({ ...base, state: "draft", ranked: 120 }, "en")).toBe("Draft of 120, not published yet");
    expect(homeState({ ...base, state: "published", seated: 60, waiting: 60 }, "en")).toBe("Published, 60 promised a seat, 60 waiting");
  });
});
