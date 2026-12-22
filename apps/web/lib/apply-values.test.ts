import { AADHAAR_MARKER, verhoeffCheckDigit } from "@newage/core/aadhaar";
import { FIXED_FIELDS } from "@newage/core/forms";
import { describe, expect, it } from "vitest";
import { shownKeys } from "./apply-fields";
import { checkValue, isSealed } from "./apply-values";

const AADHAAR = `23412341234${verhoeffCheckDigit("23412341234")}`;
const NOT_AADHAAR = `23412341234${(Number(verhoeffCheckDigit("23412341234")) + 1) % 10}`;
const spaced = `${AADHAAR.slice(0, 4)} ${AADHAAR.slice(4, 8)} ${AADHAAR.slice(8)}`;
const NOW = new Date("2026-12-22T09:00:00Z");
const check = (key: string, raw: unknown) => checkValue(key, raw, NOW);
const ok = (value: unknown) => ({ ok: true, value });
const no = (code: string) => ({ ok: false, code });

describe("which fields are encrypted before they are sent to the database", () => {
  it("is exactly the fixed list's sealed fields; a college's own question is not one", () => {
    expect(FIXED_FIELDS.filter((f) => isSealed(f.key)).map((f) => f.key).sort()).toEqual(
      [
        "apaar_id", "category_certificate_no", "family_income", "passport_no", "pwd_percentage", "pwd_type", "test_roll_number",
        "father_phone", "father_email", "father_income", "mother_phone", "mother_email", "mother_income", "guardian_phone", "guardian_email", "guardian_income",
      ].sort(),
    );
    expect(isSealed("legal_name")).toBe(false);
    expect(isSealed("q_whyus001")).toBe(false);
  });
});

describe("checking and normalising a value", () => {
  it("takes an empty box as a cleared answer for every type", () => {
    for (const key of ["legal_name", "father_phone", "family_income", "class12_year", "gender", "apaar_id", "q_whyus001"]) expect(check(key, "")).toEqual(ok(""));
    expect(check("class12_subjects", [])).toEqual(ok([]));
  });

  it("writes a phone number as the enquiry does", () => {
    expect(check("father_phone", "98765 43210")).toEqual(ok("+919876543210"));
    expect(check("father_phone", "+91 98765 43210")).toEqual(ok("+919876543210"));
    expect(check("father_phone", "12345")).toEqual(no("bad_value"));
    expect(check("father_email", " Asha@Example.TEST ")).toEqual(ok("asha@example.test"));
    expect(check("father_email", "asha")).toEqual(no("bad_value"));
  });

  it("writes amounts and percentages as plain numbers", () => {
    expect(check("family_income", "\u20B9 4,50,000")).toEqual(ok("450000"));
    expect(check("family_income", "four lakh")).toEqual(no("bad_value"));
    expect(check("class12_percentage", "87.5 %")).toEqual(ok("87.5"));
    expect(check("class12_percentage", "101")).toEqual(no("bad_value"));
    expect(check("class12_percentage", "87.555")).toEqual(no("bad_value"));
    expect(check("test_score", "99999999999")).toEqual(no("bad_value"));
  });

  it("holds years, dates and choices to what the database takes", () => {
    expect(check("class12_year", "2027")).toEqual(ok("2027"));
    expect(check("class12_year", "2028")).toEqual(no("bad_value"));
    expect(check("class12_year", "1949")).toEqual(no("bad_value"));
    expect(check("gender", "female")).toEqual(ok("female"));
    expect(check("gender", "x")).toEqual(no("bad_value"));
    expect(check("accessibility_support", "yes")).toEqual(ok("yes"));
  });

  it("says a text is too long before the database does, counting a line break as one letter", () => {
    expect(check("legal_name", "a".repeat(500))).toEqual(ok("a".repeat(500)));
    expect(check("legal_name", "a".repeat(501))).toEqual(no("too_long"));
    expect(check("domicile_state", "a".repeat(101))).toEqual(no("too_long"));
    expect(check("q_whyus001", `${"a".repeat(3999)}\r\n`)).toEqual(ok(`${"a".repeat(3999)}`));
    expect(check("q_whyus001", `a\r\nb`)).toEqual(ok("a\nb"));
    expect(check("q_whyus001", "a".repeat(4001))).toEqual(no("too_long"));
    expect(check("family_income", "1".repeat(20))).toEqual(no("bad_value"));
    expect(check("passport_no", "a".repeat(501))).toEqual(no("too_long"));
  });

  it("refuses a value that is not text, or subjects that are not rows", () => {
    expect(check("legal_name", 5)).toEqual(no("bad_value"));
    expect(check("legal_name", ["a"])).toEqual(no("bad_value"));
    expect(check("class12_subjects", "Physics")).toEqual(no("bad_value"));
    expect(check("class12_subjects", [{ name: "Physics", marks: 5, out_of: "" }])).toEqual(no("bad_value"));
  });

  it("keeps the rows of subjects that were filled, and says which rule a row breaks", () => {
    const row = (name: string, marks = "", out_of = "") => ({ name, marks, out_of });
    expect(check("class12_subjects", [row("Physics", "91", "100"), row(""), row(" Maths ")])).toEqual(ok([row("Physics", "91", "100"), row("Maths")]));
    expect(check("class12_subjects", [row("", "91")])).toEqual(no("subject_name"));
    expect(check("class12_subjects", [row("Physics", "ninety")])).toEqual(no("bad_value"));
    expect(check("class12_subjects", [row("x".repeat(101))])).toEqual(no("too_long"));
    expect(check("class12_subjects", Array.from({ length: 13 }, (_, i) => row(`S${i}`)))).toEqual(no("too_many"));
  });
});

describe("an Aadhaar number", () => {
  it("is taken out of free text, and the page is told", () => {
    expect(check("q_whyus001", `My number is ${spaced} ok`)).toEqual({ ok: true, value: `My number is ${AADHAAR_MARKER} ok`, redacted: true });
    expect(check("legal_name", AADHAAR)).toEqual({ ok: true, value: AADHAAR_MARKER, redacted: true });
    expect(check("class12_subjects", [{ name: `Art ${AADHAAR}`, marks: "", out_of: "" }])).toEqual({ ok: true, value: [{ name: `Art ${AADHAAR_MARKER}`, marks: "", out_of: "" }], redacted: true });
  });

  it("is refused in every encrypted box, so it is never stored there either", () => {
    for (const key of ["apaar_id", "passport_no", "category_certificate_no", "test_roll_number", "pwd_type", "family_income", "father_income"]) {
      expect(check(key, AADHAAR), key).toEqual(no("aadhaar"));
      expect(check(key, spaced), key).toEqual(no("aadhaar"));
    }
    expect(check("father_phone", AADHAAR)).toEqual(no("aadhaar"));
    expect(check("father_email", `${AADHAAR}@example.test`)).toEqual(no("aadhaar"));
    expect(check("pwd_percentage", AADHAAR)).toEqual(no("aadhaar"));
  });

  it("is refused in a number, year or date box", () => {
    for (const key of ["test_score", "class12_year", "class12_percentage"]) expect(check(key, spaced), key).toEqual(no("aadhaar"));
    expect(check("class12_subjects", [{ name: "Art", marks: AADHAAR, out_of: "" }])).toEqual(no("aadhaar"));
  });

  it("is not seen in an APAAR id of twelve digits whose check digit is wrong, or a phone with its country code", () => {
    expect(check("apaar_id", NOT_AADHAAR)).toEqual(ok(NOT_AADHAAR));
    expect(check("apaar_id", "1234 5678 9012")).toEqual(ok("1234 5678 9012"));
    expect(check("father_phone", "+919876543210")).toEqual(ok("+919876543210"));
  });
});

describe("which fields a person is asked", () => {
  const fields = [
    { key: "quota", show_if: [] },
    { key: "passport_no", show_if: [{ field: "quota", value: "nri" }, { field: "quota", value: "foreign" }] },
    { key: "support", show_if: [] },
    { key: "pwd_type", show_if: [{ field: "support", value: "yes" }] },
    { key: "pwd_note", show_if: [{ field: "pwd_type", value: "other" }] },
  ];
  const shown = (v: Record<string, string>) => [...shownKeys(fields, (k) => v[k] ?? "")];

  it("shows a field with no condition, and one whose condition matches any of its values", () => {
    expect(shown({})).toEqual(["quota", "support"]);
    expect(shown({ quota: "foreign" })).toEqual(["quota", "passport_no", "support"]);
    expect(shown({ quota: "nri", support: "yes" })).toEqual(["quota", "passport_no", "support", "pwd_type"]);
  });

  it("does not show a field that hangs on a hidden field, whatever that field still holds", () => {
    expect(shown({ support: "no", pwd_type: "other" })).toEqual(["quota", "support"]);
    expect(shown({ support: "yes", pwd_type: "other" })).toContain("pwd_note");
  });
});
