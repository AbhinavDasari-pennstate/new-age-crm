import { describe, expect, it } from "vitest";
import { parseReasons, reasonsText } from "./setup-forms";

describe("stage reasons as typed", () => {
  it("reads one reason a line and writes them back the same", () => {
    const text = "fees | Fees too high | फ़ीस ज़्यादा है\nchose_other|Chose another college|दूसरा कॉलेज चुना";
    const r = parseReasons(text);
    expect(r).toEqual([
      { code: "fees", name_en: "Fees too high", name_hi: "फ़ीस ज़्यादा है" },
      { code: "chose_other", name_en: "Chose another college", name_hi: "दूसरा कॉलेज चुना" },
    ]);
    expect(parseReasons(reasonsText(r ?? []))).toEqual(r);
  });

  it("allows none, and refuses a line with a part missing or one part too many", () => {
    expect(parseReasons("")).toEqual([]);
    expect(parseReasons("\n  \n")).toEqual([]);
    for (const bad of ["fees | Fees too high", "fees | | x", "| a | b", "a | b | c | d"]) expect(parseReasons(bad), bad).toBeNull();
  });
});
