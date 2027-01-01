import { describe, expect, it } from "vitest";
import { homeState, marksLine, rowWords, scoreText, type HomeRow, type ListRow } from "./merit";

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

describe("the words of a row", () => {
  it("says the category and its rank, the seat, the marks used, and nothing else when there is nothing else", () => {
    expect(rowWords(row(), "en")).toEqual({ category: "General rank 7", seat: "General seat", marks: "Class 12 91.20, entrance 612", tie: null, said: null, leftOut: null });
    expect(rowWords(row({ category: "sc", rank_category: 1, seat: { category: "sc", horizontal: "none" } }), "en").seat).toBe("SC seat");
    expect(rowWords(row({ seat: { category: "gen", horizontal: "women" } }), "en").seat).toBe("General seat for women");
    expect(rowWords(row({ seat: null }), "en").seat).toBe("Waiting");
    expect(marksLine({ entrance: "612", class_10: "80" }, "hi")).toBe("कक्षा 10 80, प्रवेश परीक्षा 612");
  });

  it("says when the seat is one that moved to them because nobody of its category was waiting", () => {
    expect(rowWords(row({ seat: { category: "st", horizontal: "none" } }), "en").seat).toBe("ST seat, moved under the rules because nobody of ST was waiting");
    expect(rowWords(row({ category: "sc", seat: { category: "sc", horizontal: "none" } }), "en").seat).toBe("SC seat");
    expect(rowWords(row({ category: "sc" }), "en").seat).toBe("General seat");
  });

  it("says why somebody with the same score stands below, what was claimed but not proven, and why somebody is not ranked", () => {
    expect(rowWords(row({ tied_by: "older" }), "en").tie).toBe("Same score as rank 11, placed after by date of birth");
    expect(rowWords(row({ said: "obc_ncl", unproven: true }), "en").said).toBe("Says OBC-NCL, certificate not verified, so counted as general");
    const out = rowWords(row({ rank_overall: null, rank_category: null, score: null, seat: null, left_out: "no_entrance" }), "en");
    expect(out).toMatchObject({ category: "General", seat: null, leftOut: "Not ranked: no entrance score" });
  });
});

describe("where a list stands on the home page", () => {
  const base: HomeRow = { programme_id: "p", name: { en: "n", hi: "n" }, quota: "general", seats: 60, ready: 42, not_ready: 0, state: "none", generated_at: null, published_at: null, rule_version: 1, ranked: 0, seated: 0, waiting: 0 };
  it("is one line in words", () => {
    expect(homeState({ ...base, seats: 0 }, "en")).toBe("No seats set");
    expect(homeState({ ...base, rule_version: null }, "en")).toBe("No rules yet");
    expect(homeState(base, "en")).toBe("42 ready, no list yet");
    expect(homeState({ ...base, state: "draft", ranked: 120 }, "en")).toBe("Draft of 120, waits for the director");
    expect(homeState({ ...base, state: "published", seated: 60, waiting: 60 }, "en")).toBe("Published, 60 seats given, 60 waiting");
  });
});
