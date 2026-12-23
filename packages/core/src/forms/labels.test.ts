import { describe, expect, it } from "vitest";
import { FIELD_GROUPS, FIELD_WORDS, OPTION_WORDS } from "./labels";
import { FIXED_FIELDS, type Words } from "./lists";

// The words a new fixed field starts with. app.form_problem holds them to these rules when the form is saved.
const AADHAAR = /(aadhaar|aadhar|adhaar|adhar|uidai)|आधार[\s\p{P}]*(नंबर|नम्बर|संख्या|कार्ड|नं)/iu;
const fine = (words: Words, max: number, where: string): void => {
  expect(words.en.trim(), where).not.toBe("");
  expect(words.hi, where).toMatch(/\p{Script=Devanagari}/u);
  expect(Math.max(words.en.length, words.hi.length), where).toBeLessThanOrEqual(max);
  expect(`${words.en} ${words.hi}`, where).not.toMatch(AADHAAR);
};

describe("the default words of the fixed fields", () => {
  it("give every field a label in both languages and put it in exactly one group", () => {
    const grouped = FIELD_GROUPS.flatMap((g) => g.keys);
    expect([...grouped].sort()).toEqual(FIXED_FIELDS.map((f) => f.key).sort());
    for (const g of FIELD_GROUPS) fine(g.title, 200, g.title.en);
    expect(Object.keys(FIELD_WORDS).sort()).toEqual(FIXED_FIELDS.map((f) => f.key).sort());
    for (const [key, words] of Object.entries(FIELD_WORDS)) {
      fine(words.label, 200, key);
      if (words.help) fine(words.help, 500, key);
    }
  });
  it("name every option of every fixed choice", () => {
    for (const f of FIXED_FIELDS.filter((x) => x.options)) {
      expect(Object.keys(OPTION_WORDS[f.key] ?? {}), f.key).toEqual([...f.options!]);
      for (const words of Object.values(OPTION_WORDS[f.key]!)) fine(words, 200, f.key);
    }
  });
});
