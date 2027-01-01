import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readSheet } from "../imports/sheet";
import { checksumOf, importScores, matchScores, readScores, sameChecksum, type ScoreCandidate, type ScorePort } from "./scores";

// The sheet reader is watched, to show that a file with the wrong checksum is never read.
vi.mock("../imports/sheet", async (original) => {
  const real = await original<typeof import("../imports/sheet")>();
  return { ...real, readSheet: vi.fn(real.readSheet) };
});

const bytes = (s: string) => new TextEncoder().encode(s);
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const read = (csv: string, o: { numberHeading?: string; scoreHeading?: string; checksum?: string } = {}) => {
  const b = bytes(csv);
  return readScores({ bytes: b, checksum: o.checksum ?? sha(b), numberHeading: o.numberHeading ?? "", scoreHeading: o.scoreHeading ?? "" });
};
const GOOD = "Application No,Score\nNA-1,612\nNA-2,540.25\n";

// In braces: a value returned from beforeEach is taken for a teardown and called.
beforeEach(() => {
  vi.mocked(readSheet).mockClear();
});

describe("checksum", () => {
  it("is the SHA-256 of the bytes, forgiving spaces and capitals in what is typed", () => {
    const b = bytes(GOOD);
    expect(checksumOf(b)).toBe(sha(b));
    const typed = ` ${sha(b).toUpperCase().replace(/(.{8})/g, "$1 ")} `;
    expect(sameChecksum(typed, sha(b))).toBe(true);
    expect(sameChecksum(sha(bytes("other")), sha(b))).toBe(false);
    expect(sameChecksum("", "")).toBe(false);
  });

  it("comes before anything of the file is read", () => {
    expect(read(GOOD, { checksum: "" })).toEqual({ code: "checksum_missing" });
    expect(read(GOOD, { checksum: "abc" })).toEqual({ code: "checksum_bad" });
    expect(read(GOOD, { checksum: sha(bytes("another file")) })).toEqual({ code: "checksum" });
    // A workbook would be refused as not CSV, and an empty file as empty, if they were looked at: neither is.
    expect(readScores({ bytes: new Uint8Array([0x50, 0x4b, 3, 4]), checksum: sha(bytes("x")), numberHeading: "", scoreHeading: "" })).toEqual({ code: "checksum" });
    expect(readScores({ bytes: new Uint8Array(0), checksum: sha(bytes("x")), numberHeading: "", scoreHeading: "" })).toEqual({ code: "checksum" });
    expect(readSheet).not.toHaveBeenCalled();
    expect(read(GOOD)).toMatchObject({ heading: "Score" });
    expect(readSheet).toHaveBeenCalledTimes(1);
  });
});

describe("readScores", () => {
  it("keeps the row number the spreadsheet shows, past blank lines", () => {
    expect(read("Roll Number,Total Marks\nR1, 612 \n\nR2,\n")).toEqual({
      heading: "Total Marks", numberHeading: "Roll Number", rows: [{ row: 2, number: "R1", score: "612" }, { row: 4, number: "R2", score: "" }],
    });
  });

  it("refuses what it cannot use", () => {
    expect(read("")).toEqual({ code: "empty" });
    expect(read("Roll No,Score\n")).toEqual({ code: "empty" });
    const xlsx = new Uint8Array([0x50, 0x4b, 3, 4, 0]);
    expect(readScores({ bytes: xlsx, checksum: sha(xlsx), numberHeading: "", scoreHeading: "" })).toEqual({ code: "not_csv" });
    const big = new Uint8Array(5 * 1024 * 1024 + 1).fill(65);
    expect(readScores({ bytes: big, checksum: sha(big), numberHeading: "", scoreHeading: "" })).toEqual({ code: "too_large" });
    expect(read(`Roll No,Score\n${"R1,1\n".repeat(20_001)}`)).toEqual({ code: "too_many_rows" });
    expect(read(`${"a,".repeat(61)}Score\nx\n`)).toEqual({ code: "unreadable" });
  });

  it("takes 20,000 rows", () => {
    const r = read(`Roll No,Score\n${"R1,1\n".repeat(20_000)}`);
    expect("rows" in r && r.rows.length).toBe(20_000);
  });

  it("matches a typed heading without regard to capitals and spaces", () => {
    expect(read("cand id,CUET Marks\nR1,5\n", { numberHeading: "CandID", scoreHeading: " cuet  marks " })).toMatchObject({ heading: "CUET Marks" });
    expect(read("Roll No,Score\nR1,5\n", { numberHeading: "Admit card" })).toEqual({ code: "number_column" });
    expect(read("Roll No,Score\nR1,5\n", { scoreHeading: "Percentile" })).toEqual({ code: "score_column" });
  });

  it("never picks one of two columns that fit", () => {
    expect(read("Roll No,Application Number,Score\nR1,NA-1,5\n")).toEqual({ code: "number_column" });
    expect(read("Roll No,Score,Total Marks\nR1,5,5\n")).toEqual({ code: "score_column" });
    expect(read("Roll No,Score,score\nR1,5,5\n", { scoreHeading: "Score" })).toEqual({ code: "score_column" });
    expect(read("Roll No,Score\nR1,5\n", { numberHeading: "Score" })).toEqual({ code: "score_column" });
    // Naming the column settles it.
    expect(read("Roll No,Application Number,Score\nR1,NA-1,5\n", { numberHeading: "roll no" })).toMatchObject({ numberHeading: "Roll No" });
  });
});

const candidate = (id: string, lead: string, number: string, roll: string | null): ScoreCandidate & { roll: string | null } => ({
  application_id: id, lead_id: lead, application_number: number, roll_enc: null, roll,
});
const people = [
  candidate("a1", "L1", "NA-2027-00001", "R 100"),
  candidate("a2", "L2", "NA-2027-00002", "R200"),
  candidate("a3", "L2", "NA-2027-00003", "R200"),
  candidate("a4", "L4", "NA-2027-00004", "R400"),
  candidate("a5", "L5", "NA-2027-00005", "R400"),
  candidate("a6", "L6", "NA-2027-00006", "na-2027-00001"),
];
const rows = (...list: [string, string][]) => list.map(([number, score], i) => ({ row: i + 2, number, score }));

describe("matchScores", () => {
  it("matches by application number or roll number without spaces and capitals, and one person's two applications both get it", () => {
    const m = matchScores(rows(["na-2027- 00001", "612"], ["r200", "540.2500"]), people);
    expect(m.scores).toEqual([{ application_id: "a1", score: 612 }, { application_id: "a2", score: 540.25 }, { application_id: "a3", score: 540.25 }]);
    expect(m.counts).toEqual({ rows: 2, matched: 2, not_found: 0, no_score: 0, twice: 0, ambiguous: 0 });
    expect(m.errors).toEqual([]);
  });

  it("takes an application number before a roll number", () => {
    expect(matchScores(rows(["NA-2027-00001", "5"]), people).scores).toEqual([{ application_id: "a1", score: 5 }]);
  });

  it("leaves a row out with its reason and number", () => {
    const m = matchScores(rows(["nobody", "5"], ["", "5"], ["R400", "5"], ["R100", "absent"], ["R200", "99"], ["r 200", "98"]), people);
    expect(m.scores).toEqual([]);
    expect(m.errors).toEqual([
      { row: 2, reason: "not_found" }, { row: 3, reason: "not_found" }, { row: 4, reason: "ambiguous" }, { row: 5, reason: "no_score" },
      { row: 6, reason: "twice" }, { row: 7, reason: "twice" },
    ]);
    expect(m.counts).toEqual({ rows: 6, matched: 0, not_found: 2, no_score: 1, twice: 2, ambiguous: 1 });
  });

  it("counts the same application number twice, and the same roll number twice", () => {
    const m = matchScores(rows(["NA-2027-00002", "5"], ["na-2027-00002", "6"]), people);
    expect(m.scores).toEqual([]);
    expect(m.counts.twice).toBe(2);
  });

  it("gives two named applications of one person each their own score", () => {
    const m = matchScores(rows(["NA-2027-00002", "50"], ["NA-2027-00003", "60"]), people);
    expect(m.scores).toEqual([{ application_id: "a2", score: 50 }, { application_id: "a3", score: 60 }]);
    expect(m.errors).toEqual([]);
  });

  it("puts a roll number row on the applications the other rows did not name", () => {
    const m = matchScores(rows(["NA-2027-00003", "60"], ["R200", "50"]), people);
    expect(m.scores).toEqual([{ application_id: "a2", score: 50 }, { application_id: "a3", score: 60 }]);
    expect(m.counts).toMatchObject({ rows: 2, matched: 2, twice: 0 });
    // A named application keeps to its own row, also when that row has no score.
    const none = matchScores(rows(["NA-2027-00003", "absent"], ["R200", "50"]), people);
    expect(none.scores).toEqual([{ application_id: "a2", score: 50 }]);
    expect(none.errors).toEqual([{ row: 2, reason: "no_score" }]);
  });

  it("keeps a named row to its application when the person has more rows that count for nothing", () => {
    const m = matchScores(rows(["NA-2027-00002", "50"], ["R200", "1"], ["R200", "2"]), people);
    expect(m.scores).toEqual([{ application_id: "a2", score: 50 }]);
    expect(m.counts.twice).toBe(2);
  });

  it("takes only scores the database keeps: 0 to 100000 with at most 8 decimals", () => {
    for (const bad of ["", "-1", "100000.1", "1e3", "99.123456789", "5,5"]) expect(matchScores(rows(["R100", bad]), people).errors).toEqual([{ row: 2, reason: "no_score" }]);
    for (const [text, value] of [["0", 0], ["100000", 100000], ["98.1234567", 98.1234567], ["99999.99999999", 99999.99999999], ["7.5000000000", 7.5]] as const) expect(matchScores(rows(["R100", text]), people).scores).toEqual([{ application_id: "a1", score: value }]);
  });

  it("names the first 500 rows only and counts them all", () => {
    const m = matchScores(Array.from({ length: 600 }, (_, i) => ({ row: i + 2, number: `x${i}`, score: "1" })), people);
    expect(m.errors).toHaveLength(500);
    expect(m.errors.at(-1)).toEqual({ row: 501, reason: "not_found" });
    expect(m.counts.not_found).toBe(600);
  });
});

describe("importScores", () => {
  const port = () => {
    const saved: Record<string, unknown>[] = [];
    const p: ScorePort = {
      candidates: vi.fn(async () => people.map((c) => ({ ...c, roll_enc: c.roll }))),
      open: async (c) => c.roll_enc,
      save: async (args) => {
        saved.push(args);
        if (args.p_expected_sha256 !== args.p_sha256) return { status: "checksum" };
        return (args.p_scores as unknown[]).length ? { status: "imported", import_id: "i1", matched: (args.p_scores as unknown[]).length } : { status: "nothing_matched" };
      },
    };
    return { p, saved };
  };
  const csv = "Roll No,Score\nR100,612\nR999,5\n";
  const input = (checksum: string) => ({
    actor: "me", intakeId: "in", programmeIds: ["p"], label: "CUET UG 2027", bytes: bytes(csv), checksum, numberHeading: "", scoreHeading: "",
  });

  it("sends the file's scores, counts and row errors", async () => {
    const { p, saved } = port();
    const r = await importScores(input(sha(bytes(csv))), p);
    expect(r).toEqual({
      status: "imported", import_id: "i1", matched: 1, heading: "Score",
      counts: { rows: 2, matched: 1, not_found: 1, no_score: 0, twice: 0, ambiguous: 0 }, errors: [{ row: 3, reason: "not_found" }],
    });
    expect(saved).toEqual([{
      p_actor: "me", p_intake_id: "in", p_programme_ids: ["p"], p_label: "CUET UG 2027", p_expected_sha256: sha(bytes(csv)), p_sha256: sha(bytes(csv)),
      p_heading: "Score", p_rows_total: 2, p_scores: [{ application_id: "a1", score: 612 }],
      p_counts: { rows: 2, matched: 1, not_found: 1, no_score: 0, twice: 0, ambiguous: 0 }, p_errors: [{ row: 3, reason: "not_found" }],
    }]);
  });

  it("has a wrong checksum written down by the database with nothing of the file, and opens no applicant", async () => {
    const { p, saved } = port();
    expect(await importScores(input(sha(bytes("x"))), p)).toEqual({ status: "checksum" });
    expect(saved).toEqual([expect.objectContaining({ p_scores: [], p_errors: [], p_counts: {}, p_rows_total: 0, p_heading: "", p_expected_sha256: sha(bytes("x")), p_sha256: sha(bytes(csv)) })]);
    expect(p.candidates).not.toHaveBeenCalled();
    expect(readSheet).not.toHaveBeenCalled();
  });

  it("asks nothing of the database for a file it cannot use", async () => {
    const { p, saved } = port();
    expect(await importScores(input(""), p)).toEqual({ status: "checksum_missing" });
    expect(await importScores({ ...input(sha(bytes(csv))), scoreHeading: "Rank" }, p)).toEqual({ status: "score_column" });
    expect(saved).toEqual([]);
    expect(p.candidates).not.toHaveBeenCalled();
  });

  it("lets the database say nothing matched", async () => {
    const { p } = port();
    const other = "Roll No,Score\nR999,5\n";
    expect(await importScores({ ...input(sha(bytes(other))), bytes: bytes(other) }, p)).toMatchObject({ status: "nothing_matched", matched: 0 });
  });
});
