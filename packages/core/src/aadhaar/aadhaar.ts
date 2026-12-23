// The Aadhaar detector (blueprint C-4, 2.2 class P4, R1-M13). An Aadhaar number is never stored, not even partly (UIDAI vault rule): free text,
// a message, a note, a form's answers and a request's words are passed through here before they are encrypted or written, and a number that
// looks like one is replaced by a marker. The detector reads digits in every script a person types them in (Latin, Devanagari, Arabic-Indic,
// fullwidth), with the separators people put between the groups (space, dash, dot, a non-breaking space, a line break).
//
// What it takes out:
//   - twelve digits, the first 2 to 9 (an Aadhaar never starts with 0 or 1), in one run, in four-four-four or in two groups of six, whose
//     last digit is the Verhoeff check digit of the rest (the checksum UIDAI uses);
//   - a number grouped four-four-four whose checksum is wrong: a typo is still the number the person meant to write.
// What it leaves: a run of 11 or 13 digits (a longer or shorter number is another number), a run with a plus in front that is a phone with the
// country code, and a twelve digit run that fails the checksum and is not grouped (an order number, a timestamp). About one random twelve digit
// number in ten passes the checksum, so a phone written without its plus as 91 and ten digits is taken out about one time in ten: that is a
// phone number in free text, which should not be there either, and the test reports the rate.

const D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6], [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1], [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4], [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
] as const;
const P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2], [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1], [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
] as const;
const INV = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9] as const;

/** Whether a string of digits, check digit last, passes the Verhoeff checksum. */
export function verhoeffValid(digits: string): boolean {
  if (!/^[0-9]+$/.test(digits)) return false;
  let c = 0;
  const rev = [...digits].reverse();
  for (let i = 0; i < rev.length; i++) c = D[c]![P[i % 8]![Number(rev[i])]!]!;
  return c === 0;
}

/** The check digit to put after `body` so that the whole passes. */
export function verhoeffCheckDigit(body: string): string {
  let c = 0;
  const rev = [...body].reverse();
  for (let i = 0; i < rev.length; i++) c = D[c]![P[(i + 1) % 8]![Number(rev[i])]!]!;
  return String(INV[c]);
}

// Digits of other scripts, one character each, so an index in the normalised text is an index in the original.
const SCRIPT_ZEROS = [0x0966, 0x0660, 0x06f0, 0xff10] as const;
function normalise(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    let ch = s[i] as string;
    for (const z of SCRIPT_ZEROS) if (code >= z && code <= z + 9) ch = String(code - z);
    out += ch;
  }
  return out;
}

const SEP = "[\\s\\u00A0\\u2010-\\u2015.\\-_]{1,3}";
const CANDIDATE = new RegExp(
  `(?<![0-9])(?:` +
    `([2-9][0-9]{11})` + //                                  one run
    `|([2-9][0-9]{3})${SEP}([0-9]{4})${SEP}([0-9]{4})` + //   four, four, four
    `|([2-9][0-9]{5})${SEP}([0-9]{6})` + //                   six, six
    `)(?![0-9])`,
  "g",
);

export type AadhaarHit = { start: number; end: number; /** "valid": the checksum passes. "shaped": grouped like one, the checksum fails. */ kind: "valid" | "shaped" };

/** Every place in the text where an Aadhaar number is, in order, with no overlap. With `validOnly`, a group whose checksum fails is
 *  stepped past, so it cannot hide a real number that starts inside it. */
export function detectAadhaar(text: string, validOnly = false): AadhaarHit[] {
  const norm = normalise(text);
  const hits: AadhaarHit[] = [];
  let m: RegExpExecArray | null;
  while ((m = CANDIDATE.exec(norm)) !== null) {
    const start = m.index;
    const end = CANDIDATE.lastIndex;
    const number = (m[1] ?? `${m[2] ?? ""}${m[3] ?? ""}${m[4] ?? ""}${m[5] ?? ""}${m[6] ?? ""}`) as string;
    const contiguous = m[1] !== undefined;
    // A plus in front of 91 and ten digits is a phone number with its country code.
    const phone = contiguous && norm[start - 1] === "+" && number.startsWith("91");
    if (!phone && verhoeffValid(number)) hits.push({ start, end, kind: "valid" });
    else if (m[2] !== undefined && !validOnly) hits.push({ start, end, kind: "shaped" });
    else CANDIDATE.lastIndex = start + 1;
  }
  return hits;
}

export const containsAadhaar = (text: string): boolean => detectAadhaar(text).length > 0;

export const AADHAAR_MARKER = "[Aadhaar removed]";

/** The text with every Aadhaar number replaced by one marker, and how many were replaced. */
export function redactAadhaar(text: string): { text: string; count: number } {
  const hits = detectAadhaar(text);
  if (hits.length === 0) return { text, count: 0 };
  let out = "";
  let at = 0;
  for (const h of hits) {
    out += text.slice(at, h.start) + AADHAAR_MARKER;
    at = h.end;
  }
  return { text: out + text.slice(at), count: hits.length };
}

/** The same for a form's answers or any value made of strings, lists and objects. The input is not changed. */
export function redactDeep<T>(value: T): { value: T; count: number } {
  let count = 0;
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") {
      const r = redactAadhaar(v);
      count += r.count;
      return r.text;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v !== null && typeof v === "object") return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return { value: walk(value) as T, count };
}
