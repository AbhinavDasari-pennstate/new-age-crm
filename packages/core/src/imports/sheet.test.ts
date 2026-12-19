import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv";
import { buildXlsx } from "./xlsx-fixture";
import { IMPORT_LIMITS, readSheet } from "./sheet";
import { readXlsx } from "./xlsx";

describe("parseCsv", () => {
  it("reads quotes, doubled quotes, commas and line breaks inside a cell", () => {
    expect(parseCsv('a,b,c\r\n"x, y","say ""hi""","line1\nline2"\r\n')).toEqual([
      ["a", "b", "c"],
      ["x, y", 'say "hi"', "line1\nline2"],
    ]);
  });

  it("drops a byte order mark and finds a semicolon or tab delimiter from the header line", () => {
    expect(parseCsv("\uFEFFname;dob\nAsha;15/03/2001\n")).toEqual([["name", "dob"], ["Asha", "15/03/2001"]]);
    expect(parseCsv("name\tdob\nAsha\t15/03/2001")).toEqual([["name", "dob"], ["Asha", "15/03/2001"]]);
  });

  it("keeps a blank line as an empty row so every later row keeps the number the spreadsheet shows", () => {
    expect(parseCsv("a,b\n\n1,2\n")).toEqual([["a", "b"], [""], ["1", "2"]]);
  });
});

describe("readXlsx", () => {
  it("reads shared strings, inline strings, numbers and booleans from the first sheet, keeping gaps and row numbers", () => {
    const bytes = buildXlsx([
      ["Name", "DOB", "Phone"],
      ["Asha Rao", 36965, "9876543210"],
      [],
      ["Dev & Co <x>", "", 9876543211],
    ]);
    expect(readXlsx(bytes)).toEqual([
      ["Name", "DOB", "Phone"],
      ["Asha Rao", "36965", "9876543210"],
      [],
      ["Dev & Co <x>", "", "9876543211"],
    ]);
  });

  it("refuses a file that is not a workbook", () => {
    expect(() => readXlsx(new Uint8Array([1, 2, 3, 4]))).toThrow();
  });

  it("refuses a workbook that counts dates from 1904, whose day numbers would be read four years early", () => {
    // Cell 39150 is 2011-03-10 in a 1904 workbook (a 15 year old) and 2007-03-09 in the usual one (an adult).
    const book = buildXlsx([["Name", "DOB"], ["Kid", 39150]], { date1904: true });
    expect(() => readXlsx(book)).toThrow(/1904/);
    expect(readSheet(book)).toEqual({ error: "date_1904" });
    expect(readSheet(buildXlsx([["Name", "DOB"], ["Adult", 39150]]))).toEqual({ headers: ["Name", "DOB"], rows: [["Adult", "39150"]] });
  });

  it("refuses an archive that claims to unpack to far more than the limit", () => {
    const bytes = buildXlsx([["a"]], { declareSize: 200 * 1024 * 1024 });
    expect(() => readXlsx(bytes)).toThrow(/too large/);
  });
});

describe("readSheet", () => {
  it("opens a CSV and an XLSX the same way: headers first, then one array per sheet row", () => {
    const csv = Buffer.from("Name,DOB\nAsha,15/03/2001\n");
    const xlsx = buildXlsx([["Name", "DOB"], ["Asha", "15/03/2001"]]);
    for (const bytes of [csv, xlsx]) {
      expect(readSheet(bytes)).toEqual({ headers: ["Name", "DOB"], rows: [["Asha", "15/03/2001"]] });
    }
  });

  it("trims trailing empty rows and cells but not the ones in the middle", () => {
    expect(readSheet(Buffer.from("a,b\n1,2\n\n3,4\n,\n\n"))).toEqual({ headers: ["a", "b"], rows: [["1", "2"], [""], ["3", "4"]] });
  });

  it("answers with a code, never throws, for a file it cannot use", () => {
    expect(readSheet(Buffer.from(""))).toEqual({ error: "empty" });
    expect(readSheet(Buffer.from("only,a,header\n"))).toEqual({ error: "empty" });
    expect(readSheet(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 9, 9, 9]))).toEqual({ error: "unreadable" });
  });

  it("refuses more rows or columns than the limits", () => {
    const rows = Array.from({ length: IMPORT_LIMITS.maxRows + 1 }, (_, i) => `n${i},x`).join("\n");
    expect(readSheet(Buffer.from(`a,b\n${rows}`))).toEqual({ error: "too_many_rows" });
    expect(readSheet(Buffer.from(Array.from({ length: IMPORT_LIMITS.maxCols + 1 }, (_, i) => `c${i}`).join(",") + "\nx"))).toEqual({ error: "too_many_columns" });
  });
});
