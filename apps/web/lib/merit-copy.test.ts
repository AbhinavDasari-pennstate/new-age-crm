import type { Rules } from "@newage/core/merit";
import { describe, expect, it } from "vitest";
import { quotaTab, ruleLines } from "./merit-copy";

const rules = (over: Partial<Rules> = {}): Rules => ({ weights: { class_12: 40, entrance: 60 }, entrance_out_of: 800, tie_breaks: ["class_12", "older"], conversions: [{ from: "st", to: "sc" }, { from: "women", to: "same" }], ...over });

describe("a quota tab", () => {
  it("carries the quota's name and its seats", () => {
    expect([quotaTab("en", "general", 45), quotaTab("en", "management", 5), quotaTab("hi", "general", 45)]).toEqual(["General quota, 45", "Management quota, 5", "सामान्य कोटा, 45"]);
  });
});

describe("the merit rules in words", () => {
  it("says the weights, the ties and the conversions, in English and in Hindi", () => {
    expect(ruleLines(rules(), "en")).toEqual([
      "Merit score out of 100: Class 12 marks 40, entrance score 60 (out of 800).",
      "Same score: higher Class 12 marks first, then the older applicant, then the lower application number.",
      "Seats nobody takes (a category's seats move only when nobody of that category is waiting): ST seats go to SC; seats for women go to the ordinary seats of the same category.",
    ]);
    expect(ruleLines(rules(), "hi")).toEqual([
      "मेरिट स्कोर 100 में से: कक्षा 12 के अंक 40, प्रवेश परीक्षा का स्कोर 60 (800 में से)।",
      "बराबर स्कोर पर: पहले कक्षा 12 के अधिक अंक, फिर बड़ी उम्र का आवेदक, फिर छोटा आवेदन नंबर।",
      "खाली रह जाने वाली सीटें (किसी श्रेणी की सीटें तभी दूसरी जगह जाती हैं जब उस श्रेणी का कोई आवेदक इंतज़ार में न हो): एसटी की सीटें एससी को; महिलाओं की सीटें उसी श्रेणी की साधारण सीटों को।",
    ]);
  });

  it("names every part, and every tie-break in both languages", () => {
    const all = rules({ weights: { class_10: 10, class_12: 20, degree: 30, entrance: 40 }, entrance_out_of: 100, tie_breaks: ["class_10", "class_12", "degree", "entrance", "older", "applied_first"], conversions: [] });
    expect(ruleLines(all, "en")).toEqual([
      "Merit score out of 100: Class 10 marks 10, Class 12 marks 20, degree marks 30, entrance score 40 (out of 100).",
      "Same score: higher Class 10 marks first, then higher Class 12 marks, then higher degree marks, then higher entrance score, then the older applicant, then whoever applied first, then the lower application number.",
      "Seats nobody takes stay empty.",
    ]);
    const hi = ruleLines(all, "hi");
    expect(hi[0]).toBe("मेरिट स्कोर 100 में से: कक्षा 10 के अंक 10, कक्षा 12 के अंक 20, डिग्री के अंक 30, प्रवेश परीक्षा का स्कोर 40 (100 में से)।");
    expect(hi[1]).toBe("बराबर स्कोर पर: पहले कक्षा 10 के अधिक अंक, फिर कक्षा 12 के अधिक अंक, फिर डिग्री के अधिक अंक, फिर प्रवेश परीक्षा का अधिक स्कोर, फिर बड़ी उम्र का आवेदक, फिर पहले आवेदन करने वाला, फिर छोटा आवेदन नंबर।");
    expect(hi[2]).toBe("खाली रह जाने वाली सीटें खाली ही रहती हैं।");
  });

  it("names the highest entrance score when the entrance score only breaks a tie", () => {
    const only = rules({ weights: { class_12: 100 }, tie_breaks: ["entrance"], conversions: [] });
    expect(ruleLines(only, "en").slice(0, 2)).toEqual(["Merit score out of 100: Class 12 marks 100.", "Same score: higher entrance score (out of 800) first, then the lower application number."]);
  });

  it("falls back to the application number alone when there is no tie-break", () => {
    expect(ruleLines(rules({ tie_breaks: [] }), "en")[1]).toBe("Same score: the lower application number first.");
    expect(ruleLines(rules({ tie_breaks: [] }), "hi")[1]).toBe("बराबर स्कोर पर: पहले छोटा आवेदन नंबर।");
  });

  it("says every conversion, and the waiting condition only for the category ones", () => {
    const line = (conversions: Rules["conversions"], lang: "en" | "hi" = "en") => ruleLines(rules({ conversions }), lang)[2];
    expect(line([{ from: "ews", to: "gen" }, { from: "obc_ncl", to: "sc" }, { from: "sc", to: "st" }])).toBe(
      "Seats nobody takes (a category's seats move only when nobody of that category is waiting): EWS seats go to General; OBC seats go to SC; SC seats go to ST.",
    );
    expect(line([{ from: "pwd", to: "same" }, { from: "defence", to: "same" }])).toBe(
      "Seats nobody takes: disability seats go to the ordinary seats of the same category; defence seats go to the ordinary seats of the same category.",
    );
    expect(line([{ from: "pwd", to: "same" }], "hi")).toBe("खाली रह जाने वाली सीटें: दिव्यांगता वाली सीटें उसी श्रेणी की साधारण सीटों को।");
  });
});
