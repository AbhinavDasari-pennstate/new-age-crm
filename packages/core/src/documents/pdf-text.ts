import { constants, inflateRawSync, inflateSync } from "node:zlib";
import { containsAadhaar, detectAadhaar } from "../aadhaar";

// The text layer of a PDF, for one purpose: so that the Aadhaar detector can look at it before the file is kept. It is not a
// viewer. It does not follow the cross-reference table: it reads every "N G obj" and every stream in the file, so a broken or
// missing table hides nothing. It errs toward finding too much text (old revisions, unused forms, several readings of one
// string), because a number it misses is stored.
//
// Known limits. A number can still get past it:
//   - drawn as a picture or as vector outlines, which includes every scanned page (there is no OCR here);
//   - set in a font with private codes and neither a ToUnicode map nor glyph names that say what they are;
//   - written by operators in another order than it is read, or cut between a page and a form it draws;
//   - cut into more than three pieces, unless each piece is one digit: that is what a row of marks looks like;
//   - inside an attached file that is itself compressed (a zip, another PDF);
//   - by someone who sets out to hide it, for example with two objects under one number.

const MAX_INFLATED = 64 * 1024 * 1024; // all streams together, every filter step counted
const MAX_OBJECTS = 20_000;
const MAX_VALUES = 1_000_000; // parsed values, which bounds the memory the objects take
const MAX_DEPTH = 64; // nested arrays and dictionaries
const MAX_TEXT = 1_000_000; // characters shown or written; far above any certificate
const MAX_MAP = 200_000; // ToUnicode entries

/** `text` is each string as it was written, kept apart. `joined` is the same strings run together, page by page. */
type Layer = { text: string; joined: string };
export type PdfText = ({ status: "ok" } & Layer) | { status: "locked" } | { status: "unreadable" };

/** Thrown for a limit: the whole file is then unreadable. Anything else that goes wrong skips one object or stream. */
const OVER = new Error("over a limit");

// --- tokens -------------------------------------------------------------------------------------------------------------

const KIND = new Uint8Array(256); // 1 white space, 2 delimiter
for (const c of [0, 9, 10, 12, 13, 32]) KIND[c] = 1;
for (const c of "()<>[]{}/%") KIND[c.charCodeAt(0)] = 2;
const isSpace = (c: number): boolean => KIND[c] === 1;
const isRegular = (c: number): boolean => KIND[c] === 0;
const isDigit = (c: number): boolean => c >= 48 && c <= 57;

type Token = { t: "end" | "str" | "name" | "word" | "[" | "]" | "<<" | ">>"; v: string; end: number };
const ESCAPES: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" };

/** A (string): nested brackets, escapes, octal and a backslash before a line end. Cut short, it is what there is. */
function literal(s: string, i: number): Token {
  let out = "";
  let from = i;
  let depth = 1;
  while (i < s.length) {
    const c = s[i];
    if (c === "(") depth++;
    else if (c === ")" && --depth === 0) break;
    else if (c === "\\") {
      out += s.slice(from, i);
      const next = s[++i] ?? "";
      if (next >= "0" && next <= "7") {
        let code = 0;
        for (let n = 0; n < 3 && (s[i] as string) >= "0" && (s[i] as string) <= "7"; n++) code = code * 8 + Number(s[i++]);
        out += String.fromCharCode(code & 255);
        from = i;
        continue;
      }
      if (next === "\r" && s[i + 1] === "\n") i++;
      else if (next !== "\r" && next !== "\n") out += ESCAPES[next] ?? next;
      from = i + 1;
    }
    i++;
  }
  return { t: "str", v: out + s.slice(from, i), end: i + 1 };
}

const fromHex = (s: string): Buffer => {
  const clean = s.replace(/[^0-9a-fA-F]+/g, "");
  return Buffer.from(clean.length % 2 ? `${clean}0` : clean, "hex");
};

function lex(s: string, i: number): Token {
  for (;;) {
    while (i < s.length && isSpace(s.charCodeAt(i))) i++;
    if (s[i] !== "%") break;
    while (i < s.length && s[i] !== "\n" && s[i] !== "\r") i++;
  }
  const c = s[i];
  if (c === undefined) return { t: "end", v: "", end: s.length };
  if (c === "(") return literal(s, i + 1);
  if (c === "[" || c === "]") return { t: c, v: c, end: i + 1 };
  if (c === "<") {
    if (s[i + 1] === "<") return { t: "<<", v: "", end: i + 2 };
    const close = s.indexOf(">", i + 1);
    const to = close < 0 ? s.length : close;
    return { t: "str", v: fromHex(s.slice(i + 1, to)).toString("latin1"), end: to + 1 };
  }
  if (c === ">" && s[i + 1] === ">") return { t: ">>", v: "", end: i + 2 };
  if (c !== "/" && !isRegular(c.charCodeAt(0))) return { t: "word", v: c, end: i + 1 };
  let end = i + 1;
  while (end < s.length && isRegular(s.charCodeAt(end))) end++;
  if (c === "/") return { t: "name", v: s.slice(i + 1, end).replace(/#([0-9a-fA-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))), end };
  return { t: "word", v: s.slice(i, end), end };
}

// --- values -------------------------------------------------------------------------------------------------------------

type Str = { s: string };
type Name = { n: string };
type Ref = { r: number };
type Val = number | null | Str | Name | Ref | Val[] | Dict;
type Dict = Map<string, Val>;
type Cursor = { s: string; i: number; count: { values: number } };

const isStr = (v: Val | undefined): v is Str => typeof v === "object" && v !== null && "s" in v;
const isRef = (v: Val | undefined): v is Ref => typeof v === "object" && v !== null && "r" in v;
const nameOf = (v: Val | undefined): string => (typeof v === "object" && v !== null && "n" in v ? v.n : "");

const REST_OF_REFERENCE = /[\0\t\n\f\r ]{1,32}[0-9]{1,10}[\0\t\n\f\r ]{1,32}R(?![^\0\t\n\f\r ()<>[\]{}/%])/y;

const wholeNumber = (t: Token): boolean => t.t === "word" && isDigit(t.v.charCodeAt(0)) && Number.isInteger(Number(t.v));

function value(c: Cursor, depth: number): Val {
  const t = lex(c.s, c.i);
  c.i = t.end;
  if (++c.count.values > MAX_VALUES) throw OVER;
  if (t.t === "str") return { s: t.v };
  if (t.t === "name") return { n: t.v };
  if (t.t === "[" || t.t === "<<") {
    if (depth >= MAX_DEPTH) throw new Error("nested too deep");
    const list: Val[] = [];
    const dict: Dict = new Map();
    for (;;) {
      const next = lex(c.s, c.i);
      if (next.t === "end" || next.t === (t.t === "[" ? "]" : ">>")) {
        c.i = next.end;
        return t.t === "[" ? list : dict;
      }
      if (t.t === "[") list.push(value(c, depth + 1));
      else {
        c.i = next.end;
        if (next.t === "name") dict.set(next.v, value(c, depth + 1));
      }
    }
  }
  if (t.t !== "word") return null;
  if (wholeNumber(t)) {
    // "12 0 R". Looked for in a bounded way: a token read from here could run to the end of the file, every time.
    REST_OF_REFERENCE.lastIndex = c.i;
    if (REST_OF_REFERENCE.test(c.s)) {
      c.i = REST_OF_REFERENCE.lastIndex;
      return { r: Number(t.v) };
    }
  }
  const n = Number(t.v);
  return Number.isFinite(n) ? n : null;
}

// --- filters ------------------------------------------------------------------------------------------------------------

/** A growing byte buffer that refuses to pass the room left. */
function sink(room: number) {
  let buf = Buffer.alloc(4096);
  let n = 0;
  const grow = (more: number) => {
    if (n + more > room) throw OVER;
    if (n + more <= buf.length) return;
    const bigger = Buffer.alloc(Math.max(buf.length * 2, n + more));
    buf.copy(bigger, 0, 0, n);
    buf = bigger;
  };
  return {
    get length() {
      return n;
    },
    push(byte: number) {
      grow(1);
      buf[n++] = byte;
    },
    /** Appends bytes already written. */
    again(from: number, length: number) {
      grow(length);
      buf.copyWithin(n, from, from + length);
      n += length;
    },
    fill(byte: number, length: number) {
      grow(length);
      buf.fill(byte, n, n + length);
      n += length;
    },
    add(bytes: Buffer) {
      grow(bytes.length);
      bytes.copy(buf, n);
      n += bytes.length;
    },
    at: (i: number) => buf[i] as number,
    done: () => buf.subarray(0, n),
  };
}

function inflate(data: Buffer, room: number): Buffer {
  // A sync flush keeps what a cut short stream did give, as viewers do.
  const options = { maxOutputLength: Math.max(1, room), finishFlush: constants.Z_SYNC_FLUSH };
  const tooBig = (e: unknown) => (e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE";
  try {
    return inflateSync(data, options);
  } catch (e) {
    if (tooBig(e)) throw OVER;
    // A wrong checksum is ignored by viewers, so read it again without one, if it starts like zlib at all.
    if (data.length < 2 || ((data[0] as number) & 15) !== 8 || data.readUInt16BE(0) % 31 !== 0) throw e;
    try {
      return inflateRawSync(data.subarray(2), options);
    } catch (again) {
      throw tooBig(again) ? OVER : again;
    }
  }
}

function lzw(data: Buffer, early: number, room: number): Buffer {
  const out = sink(room);
  // Every table entry is a piece of what was already written: where it starts and how long it is.
  const starts = new Int32Array(4096);
  const lengths = new Int32Array(4096);
  let next = 258;
  let width = 9;
  let held = 0;
  let bits = 0;
  let last = 0;
  let lastLength = 0;
  for (const byte of data) {
    held = ((held << 8) | byte) & 0xffffff;
    bits += 8;
    while (bits >= width) {
      const code = (held >>> (bits - width)) & ((1 << width) - 1);
      bits -= width;
      if (code === 257) return out.done();
      if (code === 256) {
        next = 258;
        width = 9;
        lastLength = 0;
        continue;
      }
      const at = out.length;
      if (code < 256) out.push(code);
      else if (code < next) out.again(starts[code] as number, lengths[code] as number);
      else if (code === next && lastLength > 0) {
        out.again(last, lastLength);
        out.push(out.at(last));
      } else throw new Error("bad LZW code");
      if (lastLength > 0 && next < 4096) {
        starts[next] = last;
        lengths[next++] = lastLength + 1;
      }
      last = at;
      lastLength = out.length - at;
      if (next + early >= 1 << width && width < 12) width++;
    }
  }
  return out.done();
}

function ascii85(data: Buffer, room: number): Buffer {
  const out = sink(room);
  let n = 0;
  let digits = 0;
  const flush = (bytes: number) => {
    for (let k = 0; k < bytes; k++) out.push((n >>> (24 - 8 * k)) & 255);
    n = 0;
    digits = 0;
  };
  for (const c of data) {
    if (c === 126) break; // "~>" ends it
    if (c === 122 && digits === 0) out.fill(0, 4);
    else if (c >= 33 && c <= 117) {
      n = n * 85 + (c - 33);
      if (++digits === 5) flush(4);
    }
  }
  if (digits > 1) {
    const bytes = digits - 1;
    for (; digits < 5; digits++) n = n * 85 + 84;
    flush(bytes);
  }
  return out.done();
}

function runLength(data: Buffer, room: number): Buffer {
  const out = sink(room);
  for (let i = 0; i < data.length; ) {
    const n = data[i++] as number;
    if (n === 128) break;
    if (n < 128) out.add(data.subarray(i, (i += n + 1)));
    else out.fill(data[i++] ?? 0, 257 - n);
  }
  return out.done();
}

/** Undoes the PNG and TIFF predictors. */
function unpredict(data: Buffer, parms: Dict): Buffer {
  const get = (key: string, otherwise: number) => (typeof parms.get(key) === "number" ? (parms.get(key) as number) : otherwise);
  const predictor = get("Predictor", 1);
  if (predictor <= 1) return data;
  const colors = get("Colors", 1);
  const bpc = get("BitsPerComponent", 8);
  const row = Math.ceil((colors * bpc * get("Columns", 1)) / 8);
  const pixel = Math.max(1, (colors * bpc) >> 3);
  if (!Number.isInteger(row) || row < 1 || row > 1 << 20 || pixel < 1 || pixel > row) throw new Error("bad predictor");
  if (predictor === 2) {
    if (bpc !== 8) throw new Error("bad predictor");
    const out = Buffer.from(data);
    for (let i = 0; i < out.length; i++) if (i % row >= pixel) out[i] = ((out[i] as number) + (out[i - pixel] as number)) & 255;
    return out;
  }
  const out = Buffer.alloc(data.length - Math.ceil(data.length / (row + 1)));
  for (let i = 0; i < out.length; i++) {
    const r = Math.floor(i / row);
    const type = data[r * (row + 1)] as number;
    const left = i % row >= pixel ? (out[i - pixel] as number) : 0;
    const up = r > 0 ? (out[i - row] as number) : 0;
    const corner = r > 0 && i % row >= pixel ? (out[i - row - pixel] as number) : 0;
    let add = 0;
    if (type === 1) add = left;
    else if (type === 2) add = up;
    else if (type === 3) add = (left + up) >> 1;
    else if (type === 4) {
      const p = left + up - corner;
      const [a, b, c] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)];
      add = a <= b && a <= c ? left : b <= c ? up : corner;
    }
    out[i] = ((data[i + r + 1] as number) + add) & 255;
  }
  return out;
}

/** One filter. Null for a picture format (a scan has no text) and for anything unknown. */
function unfilter(name: string, data: Buffer, parms: Dict, room: number): Buffer | null {
  if (name === "FlateDecode" || name === "Fl") return unpredict(inflate(data, room), parms);
  if (name === "LZWDecode" || name === "LZW") return unpredict(lzw(data, parms.get("EarlyChange") === 0 ? 0 : 1, room), parms);
  if (name === "ASCIIHexDecode" || name === "AHx") {
    const end = data.indexOf(">");
    return fromHex(data.toString("latin1", 0, end < 0 ? data.length : end));
  }
  if (name === "ASCII85Decode" || name === "A85") return ascii85(data, room);
  if (name === "RunLengthDecode" || name === "RL") return runLength(data, room);
  return null;
}

// --- text ---------------------------------------------------------------------------------------------------------------

const utf16 = (s: string, little: boolean): string => {
  let out = "";
  for (let i = 0; i + 1 < s.length; i += 2) out += String.fromCharCode((s.charCodeAt(i + (little ? 1 : 0)) << 8) | s.charCodeAt(i + (little ? 0 : 1)));
  return out;
};

/** A text string outside the page: UTF-16 or UTF-8 with its mark, else one byte per character. */
function textOf(s: string): string {
  if (s.startsWith("\xfe\xff")) return utf16(s.slice(2), false);
  if (s.startsWith("\xff\xfe")) return utf16(s.slice(2), true);
  if (s.startsWith("\xef\xbb\xbf")) return Buffer.from(s.slice(3), "latin1").toString("utf8");
  return s.replace(/[\x84\x85]/g, "-"); // the dashes of PDFDocEncoding
}

const GLYPHS: Record<string, string> = {
  zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9",
  space: " ", nbspace: " ", nonbreakingspace: " ", period: ".", hyphen: "-", minus: "-", endash: "-", emdash: "-", underscore: "_",
};

function glyph(name: string): string | undefined {
  if (name.length > 64) return undefined;
  const base = name.split(".")[0] as string; // "one.tf" is a one
  if (base.length === 1) return base;
  const uni = /^uni((?:[0-9A-F]{4})+)$/i.exec(base);
  if (uni) return utf16(Buffer.from(uni[1] as string, "hex").toString("latin1"), false);
  const u = /^u([0-9A-F]{4,5})$/i.exec(base);
  if (u) return String.fromCodePoint(parseInt(u[1] as string, 16));
  return Object.hasOwn(GLYPHS, base) ? GLYPHS[base] : undefined;
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * A number typed one digit to a box can sit right beside another digit (a serial number, a tick), which makes the joined
 * reading too long and leaves the spaced one all gaps. So each twelve in a short run of single digits is read by itself.
 * Only a short run: every twelve of a long grid of digits would pass the checksum somewhere.
 */
function boxed(run: Show[]): string[] {
  const found: string[] = [];
  let digits: string[] = [];
  for (const [text] of [...run, ["", null] as Show]) {
    if (/^ *\p{Nd} *$/u.test(text)) {
      digits.push(text.trim());
      continue;
    }
    if (digits.length >= 12 && digits.length <= 16) for (let i = 0; i + 12 <= digits.length; i++) found.push(digits.slice(i, i + 12).join(""));
    digits = [];
  }
  return found;
}

type CMap = { map: Map<number, string>; oneByte: boolean };
type Font = { wide: boolean; map: Map<number, string> | null; names: Map<number, string> };

const code = (s: string): number => {
  let n = 0;
  for (let i = 0; i < s.length && i < 4; i++) n = n * 256 + s.charCodeAt(i);
  return n;
};

/** bfchar, both forms of bfrange and the code space of a ToUnicode map. */
function cmap(text: string, size: { entries: number }): CMap {
  const map = new Map<number, string>();
  const put = (from: number, to: string) => {
    if (++size.entries > MAX_MAP) throw OVER;
    map.set(from, to);
  };
  // One code stands for a few characters at most (a ligature); a longer one would multiply every use of it.
  const target = (hexed: string) => utf16(hexed.slice(0, 32), false);
  let strings: string[] = [];
  let list: string[] | null = null;
  let oneByte = false;
  for (let t = lex(text, 0); t.t !== "end"; t = lex(text, t.end)) {
    // Waiting for its "end" word, a section may not pile up more than a whole map would hold.
    if (strings.length > 3 * MAX_MAP || (list && list.length > MAX_MAP)) throw OVER;
    if (t.t === "str") (list ?? strings).push(t.v);
    else if (t.t === "[") list = [];
    else if (t.t === "]" && list) {
      const [low, high] = strings.slice(-2).map(code) as [number, number];
      for (let i = 0; i < list.length && low + i <= high; i++) put(low + i, target(list[i] as string));
      strings = [];
      list = null;
    } else if (t.t === "word") {
      if (t.v === "endcodespacerange") oneByte = strings.every((s) => s.length === 1);
      if (t.v === "endbfchar") for (let i = 0; i + 1 < strings.length; i += 2) put(code(strings[i] as string), target(strings[i + 1] as string));
      if (t.v === "endbfrange") {
        for (let i = 0; i + 2 < strings.length; i += 3) {
          const low = code(strings[i] as string);
          const high = Math.min(code(strings[i + 1] as string), low + 0xffff);
          const first = target(strings[i + 2] as string);
          for (let n = low; n <= high; n++) put(n, first.slice(0, -1) + String.fromCharCode(first.charCodeAt(first.length - 1) + n - low));
        }
      }
      strings = [];
    }
  }
  return { map, oneByte };
}

/** The text of one shown string, and a second reading of it when the codes leave room for doubt. */
function read(s: string, font: Font | undefined): [string, string | null] {
  if (!font) {
    // No font to go by. Two byte codes of plain text are a zero and a letter, so try the letters too.
    let padded = s.length > 1 && s.length % 2 === 0;
    for (let i = 0; padded && i < s.length; i += 2) padded = s.charCodeAt(i) === 0;
    return [s, padded ? s.replace(/\0(.)/gs, "$1") : null];
  }
  let out = "";
  if (font.wide) {
    let low = "";
    for (let i = 0; i + 1 < s.length; i += 2) {
      const c = code(s.slice(i, i + 2));
      out += font.map ? (font.map.get(c) ?? " ") : String.fromCharCode(c);
      low += String.fromCharCode(c & 255);
    }
    return [out, font.map ? null : low];
  }
  // 0x96 and 0x97 are the dashes of WinAnsiEncoding.
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    out += font.map?.get(c) ?? font.names.get(c) ?? (c === 0x96 || c === 0x97 ? "-" : s[i]);
  }
  return [out, null];
}

// --- the file -----------------------------------------------------------------------------------------------------------

type Obj = { val: Val; at: number; start?: number };
/** What one show says, a second reading of it, and whether it is characters that were each placed by themselves. */
type Show = [string, string | null, true?];
const TWELVE = /(?<!\p{Nd})\p{Nd}{12}(?!\p{Nd})/gu;

function reader(bytes: Uint8Array): PdfText {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const s = file.toString("latin1");
  const count = { values: 0 };
  // Legitimate objects and streams do not overlap, so reading far more than the file holds means it is built to stall us.
  const allowance = 2 * s.length + 1024 * 1024;
  let parsed = 0;
  let spans = 0;
  let inflated = 0;
  let objects = 0;

  const all: Obj[] = [];
  const byNumber = new Map<number, Obj>();
  const resolve = (v: Val | undefined): Val | undefined => {
    for (let hops = 0; hops < 16 && isRef(v); hops++) v = byNumber.get(v.r)?.val;
    return v;
  };
  const dictOf = (v: Val | undefined): Dict | undefined => {
    const r = resolve(v);
    return r instanceof Map ? r : undefined;
  };

  /** The value at a place in the file, or nothing when it cannot be read. */
  const parse = (at: number): { val: Val; end: number } | null => {
    const c: Cursor = { s, i: at, count };
    let found: { val: Val; end: number } | null = null;
    try {
      found = { val: value(c, 0), end: c.i };
    } catch (e) {
      if (e === OVER) throw e;
    }
    parsed += c.i - at;
    if (parsed > allowance) throw OVER;
    return found;
  };

  // Every "12 0 obj", wherever it is.
  for (let at = s.indexOf("obj"); at >= 0; at = s.indexOf("obj", at + 3)) {
    let i = at - 1;
    const back = (test: (c: number) => boolean): boolean => {
      const from = i;
      while (i >= 0 && test(s.charCodeAt(i))) i--;
      return i < from;
    };
    if (!back(isSpace) || !back(isDigit) || !back(isSpace)) continue;
    const to = i + 1;
    if (!back(isDigit) || (at + 3 < s.length && isRegular(s.charCodeAt(at + 3)))) continue;
    if (++objects > MAX_OBJECTS) throw OVER;
    const found = parse(at + 3);
    if (!found) continue;
    const obj: Obj = { val: found.val, at };
    if (found.val instanceof Map) {
      // A window, not the whole file: an open bracket here must not be read to the end once per object.
      const t = lex(s.slice(found.end, found.end + 1024), 0);
      if (t.t === "word" && t.v === "stream") {
        // The data starts after the line end that follows the word.
        let start = found.end + t.end;
        if (s[start] === "\r") start++;
        if (s[start] === "\n") start++;
        obj.start = start;
      }
    }
    all.push(obj);
    byNumber.set(Number(s.slice(i + 1, to)), obj);
  }

  const trailers: Dict[] = [];
  for (let at = s.indexOf("trailer"); at >= 0; at = s.indexOf("trailer", at + 7)) {
    const found = parse(at + 7);
    if (found?.val instanceof Map) trailers.push(found.val);
  }
  // We do not decrypt, also not a file that opens without a password.
  if (trailers.some((t) => t.has("Encrypt")) || all.some((o) => o.val instanceof Map && nameOf(o.val.get("Type")) === "XRef" && o.val.has("Encrypt"))) {
    return { status: "locked" };
  }

  const ends: number[] = [];
  for (let at = s.indexOf("endstream"); at >= 0; at = s.indexOf("endstream", at + 9)) ends.push(at);

  /** Where a stream stops: by its stated length if "endstream" follows there, else at the next "endstream". */
  const streamEnd = (start: number, length: Val | undefined): number => {
    if (typeof length === "number" && length >= 0) {
      let at = start + length;
      for (let n = 0; n < 32 && isSpace(s.charCodeAt(at)); n++) at++;
      if (s.startsWith("endstream", at)) return start + length;
    }
    let low = 0;
    let high = ends.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if ((ends[mid] as number) < start) low = mid + 1;
      else high = mid;
    }
    return ends[low] ?? s.length;
  };

  /** A stream's bytes with its filters undone, or null when they cannot be. */
  const decode = (o: Obj): Buffer | null => {
    if (o.start === undefined || !(o.val instanceof Map)) return null;
    let data: Buffer = file.subarray(o.start, streamEnd(o.start, resolve(o.val.get("Length"))));
    spans += data.length;
    if (spans > allowance) throw OVER;
    const filter = resolve(o.val.get("Filter"));
    const parms = resolve(o.val.get("DecodeParms"));
    const filters = Array.isArray(filter) ? filter : filter === undefined ? [] : [filter];
    if (filters.length > 8) return null;
    for (const [i, f] of filters.entries()) {
      let out: Buffer | null;
      try {
        out = unfilter(nameOf(resolve(f)), data, dictOf(Array.isArray(parms) ? parms[i] : parms) ?? new Map(), MAX_INFLATED - inflated);
      } catch (e) {
        if (e === OVER) throw e;
        // It may have inflated a long way before it broke, and deflate makes at most 1032 bytes of one.
        if ((inflated += data.length * 1032) > MAX_INFLATED) throw OVER;
        return null;
      }
      if (!out) return null;
      data = out;
      inflated += data.length;
      if (inflated > MAX_INFLATED) throw OVER;
    }
    if (filters.length === 0) inflated += data.length;
    if (inflated > MAX_INFLATED) throw OVER;
    return data;
  };

  // Object streams hold more objects, packed and usually compressed.
  for (const stm of all.filter((o) => o.val instanceof Map && nameOf(o.val.get("Type")) === "ObjStm")) {
    const dict = stm.val as Dict;
    const n = resolve(dict.get("N"));
    const first = resolve(dict.get("First"));
    const text = decode(stm)?.toString("latin1");
    if (text === undefined || typeof n !== "number" || n < 0 || typeof first !== "number") continue;
    if ((objects += n) > MAX_OBJECTS) throw OVER;
    const header: number[] = [];
    for (let t = lex(text, 0); header.length < 2 * n && wholeNumber(t); t = lex(text, t.end)) header.push(Number(t.v));
    let used = 0;
    for (let k = 0; k + 1 < header.length; k += 2) {
      const c: Cursor = { s: text, i: first + (header[k + 1] as number), count };
      const from = c.i;
      try {
        const obj: Obj = { val: value(c, 0), at: stm.at };
        all.push(obj);
        if ((byNumber.get(header[k] as number)?.at ?? -1) <= stm.at) byNumber.set(header[k] as number, obj);
      } catch (e) {
        if (e === OVER) throw e;
      }
      used += Math.max(0, c.i - from);
      if (used > 2 * text.length + 1024 * 1024) throw OVER;
    }
  }

  // Every string that is written outside the page, and which streams are fonts and maps rather than content.
  const strings: string[] = [];
  const fields: Show[] = [];
  const notContent = new Set<number>();
  let characters = 0;
  const took = (n: number) => {
    if ((characters += n) > MAX_TEXT) throw OVER;
  };
  const write = (text: string) => {
    took(text.length);
    strings.push(text);
  };
  const walk = (v: Val): void => {
    if (isStr(v)) write(textOf(v.s));
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v instanceof Map) {
      // A signature's bytes, the file identifier and digests are random bytes, not text.
      const signature = v.has("ByteRange") || v.has("SubFilter") || nameOf(v.get("Type")) === "Sig";
      for (const [key, x] of v) {
        if (key === "ID" || key === "CheckSum" || (signature && (key === "Contents" || key === "Cert"))) continue;
        if (isRef(x) && (key === "ToUnicode" || key === "CIDToGIDMap" || key.startsWith("FontFile"))) notContent.add(x.r);
        // Field values are also read side by side: a number typed into one box per group is still the number.
        if (key === "V" && isStr(x)) fields.push([textOf(x.s), null]);
        walk(x);
      }
    }
  };
  trailers.forEach(walk);
  all.forEach((o) => walk(o.val));
  const skipped = new Set([...notContent].map((n) => byNumber.get(n)));

  const size = { entries: 0 };
  const cmaps = new Map<Obj, CMap>();
  const fontCache = new Map<Dict, Font>();
  // Many fonts, pages or resources can point at one long list. Each list is read once, or the file could stall us.
  const nameCache = new Map<Val[], Map<number, string>>();
  const glyphNames = (differences: Val[]): Map<number, string> => {
    let names = nameCache.get(differences);
    if (names) return names;
    nameCache.set(differences, (names = new Map()));
    let at = 0;
    for (const item of differences) {
      if (typeof item === "number") at = item;
      else {
        const text = glyph(nameOf(item));
        if (text !== undefined) names.set(at, text);
        at++;
      }
    }
    return names;
  };
  const fontOf = (dict: Dict): Font => {
    let font = fontCache.get(dict);
    if (font) return font;
    let toUnicode: CMap | undefined;
    const ref = dict.get("ToUnicode");
    const stm = isRef(ref) ? byNumber.get(ref.r) : undefined;
    if (stm) {
      toUnicode = cmaps.get(stm);
      if (!toUnicode) {
        const data = decode(stm);
        if (data) cmaps.set(stm, (toUnicode = cmap(data.toString("latin1"), size)));
      }
    }
    const differences = resolve(dictOf(dict.get("Encoding"))?.get("Differences"));
    const names = Array.isArray(differences) ? glyphNames(differences) : new Map<number, string>();
    font = { wide: nameOf(dict.get("Subtype")) === "Type0" && !toUnicode?.oneByte, map: toUnicode?.map ?? null, names };
    fontCache.set(dict, font);
    return font;
  };

  const runs: Show[][] = [];

  /** Runs one content stream and collects what it shows. */
  const interpret = (content: string, resources: Dict | undefined): void => {
    const fonts = dictOf(resources?.get("Font"));
    const states = dictOf(resources?.get("ExtGState"));
    const shows: Show[] = [];
    const outer: (Font | undefined)[] = [];
    let font: Font | undefined;
    let pending: string[] = [];
    let waiting = 0;
    let name = "";
    let operand = 0;
    // Some producers place every character by itself (wkhtmltopdf does): those of one text object that only step along the line
    // are one string. True while the next single character would carry on the last.
    let along = false;
    for (let t = lex(content, 0); t.t !== "end"; t = lex(content, t.end)) {
      if (t.t === "str") {
        if (name === "ActualText") write(textOf(t.v));
        name = "";
        pending.push(t.v);
        // Each string costs at least one, so that empty ones cannot pile up either.
        if ((waiting += t.v.length + 1) > MAX_TEXT) throw OVER;
        continue;
      }
      if (t.t === "name") name = t.v;
      if (t.t !== "word") continue;
      const c = t.v.charCodeAt(0);
      if (isDigit(c) || c === 43 || c === 45 || c === 46) {
        operand = Number(t.v); // also in the middle of a TJ list
        continue;
      }
      if (t.v === "Tj" || t.v === "TJ" || t.v === "'" || t.v === '"') {
        const readings = pending.map((p) => read(p, font));
        const text = readings.map((r) => r[0]).join("");
        const second = readings.some((r) => r[1] !== null) ? readings.map((r) => r[1] ?? r[0]).join("") : null;
        took(text.length + 1);
        const last = shows.at(-1);
        const single = (second ?? text).length === 1;
        if (last && along && single && t.v.length === 2) {
          if (last[1] !== null || second !== null) last[1] = (last[1] ?? last[0]) + (second ?? text);
          last[0] += text;
          last[2] = true;
        } else shows.push([text, second]);
        along = single;
      } else if (t.v === "Td" || t.v === "TD") {
        if (operand !== 0) along = false;
      } else if (t.v === "Tm" || t.v === "T*" || t.v === "BT") {
        along = false;
      } else if (t.v === "Tf") {
        const dict = dictOf(fonts?.get(name));
        font = dict && fontOf(dict);
      } else if (t.v === "gs") {
        const set = resolve(dictOf(states?.get(name))?.get("Font"));
        const dict = Array.isArray(set) ? dictOf(set[0]) : undefined;
        if (dict) font = fontOf(dict);
      } else if (t.v === "q") {
        if (outer.length < 256) outer.push(font);
      } else if (t.v === "Q") {
        if (outer.length > 0) font = outer.pop();
      } else if (t.v === "ID") {
        // The bytes of a picture inside the page: jump to the "EI" that stands on its own.
        let at = content.indexOf("EI", t.end);
        while (at >= 0 && !(isSpace(content.charCodeAt(at - 1)) && !isRegular(content.charCodeAt(at + 2) || 32))) at = content.indexOf("EI", at + 2);
        t = { ...t, end: at < 0 ? content.length : at + 2 };
      }
      pending = [];
      waiting = 0;
    }
    if (shows.length > 0) runs.push(shows);
  };

  // Pages first, each with its own fonts. A form drawn by a page may lean on the page's fonts, so remember who draws what.
  const drawnBy = new Map<number, Dict>();
  const lent = new Set<Dict>();
  const lend = (resources: Dict | undefined) => {
    const xobjects = dictOf(resources?.get("XObject"));
    if (!resources || !xobjects || lent.has(xobjects)) return;
    lent.add(xobjects);
    for (const x of xobjects.values()) if (isRef(x) && !drawnBy.has(x.r)) drawnBy.set(x.r, resources);
  };
  /** Streams already opened, and whether that worked. */
  const tried = new Map<Obj, boolean>();
  const lists = new Set<Val[]>();
  let pages = 0;
  let claimed = 0;
  let decoded = 0;
  for (const o of all) {
    if (!(o.val instanceof Map) || nameOf(o.val.get("Type")) !== "Page") continue;
    pages++;
    let node: Dict | undefined = o.val;
    let resources: Dict | undefined;
    for (let hops = 0; node && !resources && hops < 32; hops++) {
      resources = dictOf(node.get("Resources"));
      node = dictOf(node.get("Parent"));
    }
    lend(resources);
    const contents = o.val.get("Contents");
    const many = resolve(contents);
    if (Array.isArray(many)) {
      if (lists.has(many)) continue;
      lists.add(many);
    }
    const parts: string[] = [];
    for (const part of Array.isArray(many) ? many : contents === undefined ? [] : [contents]) {
      claimed++;
      const stm = isRef(part) ? byNumber.get(part.r) : undefined;
      if (!stm) continue;
      let worked = tried.get(stm);
      if (worked === undefined) {
        const data = decode(stm);
        if (data) parts.push(data.toString("latin1"));
        tried.set(stm, (worked = data !== null));
      }
      if (worked) decoded++;
    }
    if (parts.length > 0) interpret(parts.join("\n"), resources);
  }
  // What a page holds and we cannot read may be the number.
  if (pages === 0 || decoded < claimed) return { status: "unreadable" };

  // Then every other stream: forms, annotation appearances, patterns, and the XML of metadata, forms data and attachments.
  for (const o of all) if (o.val instanceof Map && o.start !== undefined) lend(dictOf(o.val.get("Resources")));
  const numbers = new Map([...byNumber].map(([n, o]) => [o, n]));
  for (const o of all) {
    if (!(o.val instanceof Map) || o.start === undefined || tried.has(o) || skipped.has(o)) continue;
    const type = nameOf(o.val.get("Type"));
    const subtype = nameOf(o.val.get("Subtype"));
    if (type === "XRef" || type === "ObjStm" || subtype === "Image") continue;
    const data = decode(o);
    if (!data) continue;
    const content = data.toString("latin1");
    // XML starts with a tag (after its byte order mark, if any), and a tag's name holds something a hex string cannot.
    const head = content.slice(0, 256).replace(/^\xef\xbb\xbf/, "").trimStart();
    const xml = type === "Metadata" || type === "EmbeddedFile" || subtype === "XML" || /^<[^<>]{0,64}?[^0-9a-fA-F\s<>]/.test(head);
    if (xml) {
      const text = content.startsWith("\xfe\xff") || content.startsWith("\xff\xfe") ? textOf(content) : data.toString("utf8");
      // Like the file identifier, the UUIDs that editors write are random, and their middle groups can look like a number.
      write(text.replace(UUID, " "));
    } else interpret(content, dictOf(o.val.get("Resources")) ?? drawnBy.get(numbers.get(o) ?? -1));
  }

  // A number can be cut into any number of shows with moves between them, so each page is also joined with nothing and joined
  // with a space, and again in the second reading when there is one. A semicolon keeps unlike things apart.
  if (fields.length > 0) runs.push(fields);
  const views: ((show: Show) => string)[] = [(show) => show[0]];
  if (runs.some((r) => r.some((show) => show[1] !== null))) views.push((show) => show[1] ?? show[0]);
  const glued = (glue: string): string => views.map((view) => runs.map((r) => r.map(view).join(glue)).join("\n")).join("\n;\n");
  // Joined with nothing, the marks in a row of cells also make twelve digits, and one row in ten would pass the checksum. A
  // number is cut into its three groups at most, or typed one digit to a box (boxed, above).
  const touching = (run: Show[], view: (show: Show) => string): string => {
    const starts = new Set<number>();
    let text = "";
    for (const show of run) {
      starts.add(text.length);
      text += view(show);
    }
    return text.replace(TWELVE, (digits, at: number) => ([...digits].filter((_, i) => i > 0 && starts.has(at + i)).length > 2 ? ";" : digits));
  };
  const apart = "\n;\n";
  return { status: "ok", text: [glued(apart), ...strings].join(apart), joined: [...views.flatMap((view) => runs.map((r) => touching(r, view))), glued(" "), ...runs.flatMap(boxed), ...runs.flat().flatMap((s) => (s[2] ? boxed([...s[0]].map((d) => [d, null])) : []))].join(apart) };
}

/** Whether the text layer holds an Aadhaar number. Within one string a mistyped one counts too. Across strings the checksum must
 *  pass, or three years in three cells of a marksheet would be a number. */
export const holdsAadhaar = (layer: Layer): boolean => containsAadhaar(layer.text) || detectAadhaar(layer.joined, true).length > 0;

/** The text of a PDF, or why there is none to be had. Never throws. */
export function pdfText(bytes: Uint8Array): PdfText {
  try {
    return reader(bytes);
  } catch {
    // Over a limit, or a shape of damage nothing above expected: either way it was not read.
    return { status: "unreadable" };
  }
}
