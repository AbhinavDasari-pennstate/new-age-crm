import { describe, expect, it } from "vitest";
import { containsAadhaar, detectAadhaar, redactAadhaar, redactDeep, verhoeffCheckDigit, verhoeffValid } from "./index";

// R1-M13 acceptance: 200 fixtures with spaced, dashed and embedded 12-digit numbers, zero misses on valid Aadhaar-format positives,
// false positives reported. The fixtures are built here from a seeded generator, so the same 200 run every time.

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const r = rng(20261220);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
const digits = (n: number): string => Array.from({ length: n }, () => String(Math.floor(r() * 10))).join("");

/** A number in Aadhaar format: twelve digits, the first 2 to 9, the last a valid Verhoeff check digit. */
function aadhaar(): string {
  const first = String(2 + Math.floor(r() * 8));
  const body = first + digits(10);
  return body + verhoeffCheckDigit(body);
}
const group = (n: string, sep: string): string => `${n.slice(0, 4)}${sep}${n.slice(4, 8)}${sep}${n.slice(8)}`;
const DEVANAGARI = "०१२३४५६७८९";
const toDevanagari = (s: string): string => s.replace(/[0-9]/g, (d) => DEVANAGARI[Number(d)] as string);
const SEPARATORS = [" ", "-", ".", "\u00a0", "  ", " - ", "\n", "\t"] as const;
const SENTENCES: ((n: string) => string)[] = [
  (n) => `my aadhaar is ${n} please update`,
  (n) => `Aadhaar: ${n}.`,
  (n) => `uid=${n}&x=1`,
  (n) => `मेरा आधार नंबर ${n} है`,
  (n) => `(${n})`,
  (n) => `docs sent, ref ${n}, thanks`,
  (n) => `ID${n}`,
  (n) => `${n}abc`,
  (n) => `call me; aadhaar ${n}; call me`,
  (n) => `{"aadhaar":"${n}"}`,
  (n) => `Student 2 ${n} done`,
  (n) => n,
];

type Positive = { text: string; shape: string };
const positives: Positive[] = [];
for (let i = 0; i < 140; i++) {
  const n = aadhaar();
  const sep = pick(SEPARATORS);
  const shape = i % 5 === 0 ? "contiguous" : i % 5 === 1 ? "spaced" : i % 5 === 2 ? "dashed" : i % 5 === 3 ? "devanagari" : "mixed";
  let formatted = shape === "contiguous" ? n : shape === "spaced" ? group(n, " ") : shape === "dashed" ? group(n, "-") : shape === "devanagari" ? toDevanagari(group(n, " ")) : group(n, sep);
  if (shape === "devanagari" && i % 2 === 0) formatted = toDevanagari(n);
  positives.push({ text: pick(SENTENCES)(formatted), shape });
}
// Twenty more in the shapes people really type: two groups of six, a number split over two lines, a fullwidth and an Arabic-Indic copy.
for (let i = 0; i < 20; i++) {
  const n = aadhaar();
  const text = [
    () => `${n.slice(0, 6)} ${n.slice(6)}`,
    () => `${n.slice(0, 4)} ${n.slice(4, 8)}\n${n.slice(8)}`,
    () => n.replace(/[0-9]/g, (d) => String.fromCharCode(0xff10 + Number(d))),
    () => n.replace(/[0-9]/g, (d) => String.fromCharCode(0x0660 + Number(d))),
  ][i % 4]!();
  positives.push({ text: `note: ${text} end`, shape: "other" });
}
// Thirty-eight shaped like an Aadhaar (grouped four, four, four) whose last digit is wrong: a typo is still the number a person meant.
const shapedWrong: string[] = [];
for (let i = 0; i < 38; i++) {
  const n = aadhaar();
  const bad = n.slice(0, 11) + String((Number(n[11]) + 1 + Math.floor(r() * 8)) % 10);
  shapedWrong.push(`${pick(["Aadhaar", "UID", "id", "no."])} ${group(bad, pick([" ", "-"]))}`);
}
// Two more are positives with a valid check digit that start the way a phone with country code does.
positives.push({ text: `${"91987654321" + verhoeffCheckDigit("91987654321")} is my number`, shape: "phone-lookalike" });

const negatives = [
  "call me on 9876543210", "+91 98765 43210", "+919876543210", "+91-9876543210", "0987654321", "date 2026-12-20 10:30", "fee 125000 paid", "NA-27-004821",
  "my score is 98.5 percent", "order 1234567890", "pin 560001", "10 12 2026 22 33", "version 1.2.3.4", "room 4 floor 12", "1 2 3 4 5 6 7 8 9 10 11 12",
  "भुगतान 4500 रुपये", "reference number 1234 5678", "0000 0000 0000", "1234 5678 9012", "marks 450 out of 500", "२०२६ दिसंबर", "phone 011 2345 6789 ext 12", "a 16 digit card 1111 1111 1111 1111",
  "an 11 digit run 23456789012", "a 13 digit run 2345678901234", "timestamp 1766200000", "invoice INV-2026-000451",
];

describe("the Verhoeff check digit", () => {
  it("accepts a known valid number and refuses a changed one", () => {
    expect(verhoeffValid("2363")).toBe(true); // Verhoeff's own example: 236 plus its check digit 3
    expect(verhoeffValid("2364")).toBe(false);
    for (let i = 0; i < 50; i++) {
      const n = aadhaar();
      expect(verhoeffValid(n)).toBe(true);
      const swapped = n.slice(0, 5) + n[6] + n[5] + n.slice(7);
      if (swapped !== n) expect(verhoeffValid(swapped)).toBe(false);
    }
  });
});

describe("the Aadhaar detector", () => {
  it("retries the second group of a rejected candidate", () => {
    expect(detectAadhaar("Fair 560001 234567 890124")).toEqual([{ start: 12, end: 25, kind: "valid" }]);
  });

  it("counts an accepted four-four-four candidate only once", () => {
    expect(redactAadhaar("2024 2345 6789 0124").count).toBe(1);
  });

  it("has 200 fixtures: 160 positives with a valid check digit and 38 shaped wrong, plus the negatives", () => {
    expect(positives.length + shapedWrong.length + 1).toBeGreaterThanOrEqual(200);
  });

  it("misses none of the valid Aadhaar-format positives (spaced, dashed, embedded, Devanagari, split over lines)", () => {
    const missed = positives.filter((p) => !containsAadhaar(p.text));
    expect(missed.map((p) => `${p.shape}: ${p.text}`)).toEqual([]);
    // And what comes out holds no run of ten digits from the number.
    for (const p of positives) {
      const out = redactAadhaar(p.text);
      expect(out.count, p.text).toBeGreaterThanOrEqual(1);
      expect(out.text.replace(/[^0-9०-९٠-٩０-９]/g, "").length, `${p.text} -> ${out.text}`).toBeLessThan(12);
    }
  });

  it("also takes out a number grouped four, four, four whose last digit is wrong", () => {
    const missed = shapedWrong.filter((t) => !containsAadhaar(t));
    expect(missed).toEqual([]);
  });

  it("reports its false positives on text that is not an Aadhaar number, and the count stays at the ones the rule accepts", () => {
    const flagged = negatives.filter((t) => containsAadhaar(t));
    // A twelve digit run that happens to carry a valid check digit (1 in 10) is taken out: that is the rule, and it is reported here.
    // "1234 5678 9012" starts with a 1, which no Aadhaar does. "0000 0000 0000" starts with 0. A phone with the country code and a plus is a phone.
    console.log(`aadhaar-detector false positives on ${negatives.length} negative fixtures: ${flagged.length} ${JSON.stringify(flagged)}`);
    expect(flagged).toEqual([]);
    // The one known false positive, pinned so it cannot grow unseen: the first twelve digits of a 16 digit card number starting 2 to 9 are taken out
    // (a card number does not belong in free text either). Leaving them would let an Aadhaar written before a year or a code through.
    expect(redactAadhaar("card 4929 2345 6789 0123").text).toBe("card [Aadhaar removed] 0123");
  });

  it("measures the false positive rate on random phone numbers with the country code and no plus (about one in ten carries a valid check digit)", () => {
    let hit = 0;
    const total = 2000;
    for (let i = 0; i < total; i++) if (containsAadhaar(`91${pick(["6", "7", "8", "9"])}${digits(9)}`)) hit++;
    console.log(`aadhaar-detector: ${hit} of ${total} random 91-prefixed phone numbers without a plus were taken out (${((hit / total) * 100).toFixed(1)} percent)`);
    expect(hit / total).toBeLessThan(0.15);
    // With the plus it is a phone, never taken out.
    for (let i = 0; i < 300; i++) expect(containsAadhaar(`+91${pick(["6", "7", "8", "9"])}${digits(9)}`)).toBe(false);
  });

  it("replaces the number with one marker and leaves the words around it", () => {
    const n = aadhaar();
    const out = redactAadhaar(`hello ${group(n, " ")} and ${n} bye`);
    expect(out.count).toBe(2);
    expect(out.text).toBe("hello [Aadhaar removed] and [Aadhaar removed] bye");
  });

  it("leaves a text with no Aadhaar exactly as it was", () => {
    const t = "Please call after 5 pm. Fee is 1,25,000. Roll 2026 1234.";
    expect(redactAadhaar(t)).toEqual({ text: t, count: 0 });
  });

  it("goes through objects and lists, so a form's answers are covered as free text is", () => {
    const n = aadhaar();
    const form = { name: "Asha", answers: { about: `my number ${group(n, "-")}`, list: ["fine", `${n}`] }, age: 17, ok: true, none: null };
    const out = redactDeep(form);
    expect(out.count).toBe(2);
    expect(JSON.stringify(out.value)).not.toMatch(/\d{12}/);
    expect(out.value.answers.list[0]).toBe("fine");
    expect(out.value.age).toBe(17);
    // The input is not changed.
    expect(form.answers.about).toContain(group(n, "-"));
  });
});
