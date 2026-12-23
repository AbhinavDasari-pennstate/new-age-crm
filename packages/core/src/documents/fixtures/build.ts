// Small PDFs made by hand for the tests: objects in order, numbered from 1, no cross-reference table unless asked for.

import { deflateSync } from "node:zlib";

export type Obj = string | { dict: string; data: Buffer | string };

export function pdf(objects: Obj[], opts: { before?: string; after?: string } = {}): Buffer {
  const parts: Buffer[] = [Buffer.from(`${opts.before ?? ""}%PDF-1.7\n`, "latin1")];
  objects.forEach((o, i) => {
    if (typeof o === "string") {
      parts.push(Buffer.from(`${i + 1} 0 obj\n${o}\nendobj\n`, "latin1"));
      return;
    }
    const data = typeof o.data === "string" ? Buffer.from(o.data, "latin1") : o.data;
    const length = o.dict.includes("/Length") ? "" : `/Length ${data.length}`;
    parts.push(Buffer.from(`${i + 1} 0 obj\n<<${o.dict}${length}>>\nstream\n`, "latin1"), data, Buffer.from("\nendstream\nendobj\n"));
  });
  parts.push(Buffer.from(`${opts.after ?? "trailer\n<</Root 1 0 R>>\n%%EOF\n"}`, "latin1"));
  return Buffer.concat(parts);
}

export const HELVETICA = "<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>";

export type Page = {
  content: Obj | string;
  font?: Obj;
  /** Added inside the page's /Resources. */
  resources?: string;
  /** Added inside the page dictionary. */
  page?: string;
  /** Objects 6, 7, 8 and on. */
  more?: Obj[];
};

/** One page: 1 catalog, 2 page tree, 3 page, 4 font /F1, 5 content, then whatever else. */
export function onePage(p: Page, opts: Parameters<typeof pdf>[1] = {}): Buffer {
  return pdf(
    [
      "<</Type/Catalog/Pages 2 0 R>>",
      "<</Type/Pages/Kids[3 0 R]/Count 1>>",
      `<</Type/Page/Parent 2 0 R/Resources<</Font<</F1 4 0 R>>${p.resources ?? ""}>>/Contents 5 0 R${p.page ?? ""}>>`,
      p.font ?? HELVETICA,
      typeof p.content === "object" ? p.content : { dict: "", data: p.content },
      ...(p.more ?? []),
    ],
    opts,
  );
}

/** Milliseconds of processor time this process has used: a time limit held against it does not fail on a busy machine. */
export const cpuMs = (): number => {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
};

export const show = (s: string): string => `BT /F1 12 Tf 10 700 Td (${s}) Tj ET`;

export const flate = (s: string | Buffer): Buffer => deflateSync(typeof s === "string" ? Buffer.from(s, "latin1") : s);

export const hex = (b: Buffer): string => `${b.toString("hex")}>`;

export function ascii85(b: Buffer): string {
  let out = "";
  for (let i = 0; i < b.length; i += 4) {
    const chunk = b.subarray(i, i + 4);
    let n = 0;
    for (let k = 0; k < 4; k++) n = n * 256 + (chunk[k] ?? 0);
    if (chunk.length === 4 && n === 0) {
      out += "z";
      continue;
    }
    let five = "";
    for (let k = 0; k < 5; k++) {
      five = String.fromCharCode((n % 85) + 33) + five;
      n = Math.floor(n / 85);
    }
    out += five.slice(0, chunk.length + 1);
  }
  return `${out}~>`;
}

/** LZW as PDF writes it: codes of 9 to 12 bits, most significant first, the width growing one code early. */
export function lzw(b: Buffer): Buffer {
  const out: number[] = [];
  let bits = 0;
  let held = 0;
  let width = 9;
  const put = (code: number) => {
    held = ((held << width) | code) >>> 0;
    bits += width;
    while (bits >= 8) {
      out.push((held >>> (bits - 8)) & 255);
      bits -= 8;
    }
    held &= (1 << bits) - 1;
  };
  let table = new Map<string, number>();
  let next = 258;
  const reset = () => {
    put(256);
    table = new Map();
    next = 258;
    width = 9;
  };
  reset();
  let word = "";
  const code = (w: string) => (w.length === 1 ? w.charCodeAt(0) : (table.get(w) as number));
  for (const byte of b) {
    const c = String.fromCharCode(byte);
    const both = word + c;
    if (word === "" || table.has(both)) {
      word = both;
      continue;
    }
    put(code(word));
    table.set(both, next++);
    if (next === 1 << width && width < 12) width++;
    if (next >= 4094) reset();
    word = c;
  }
  if (word !== "") {
    put(code(word));
    next++;
    if (next === 1 << width && width < 12) width++;
  }
  put(257);
  if (bits > 0) out.push((held << (8 - bits)) & 255);
  return Buffer.from(out);
}

export function runLength(b: Buffer): Buffer {
  const out: number[] = [];
  for (let i = 0; i < b.length; ) {
    let same = 1;
    while (same < 128 && b[i + same] === b[i]) same++;
    if (same > 1) {
      out.push(257 - same, b[i] as number);
      i += same;
      continue;
    }
    let n = 1;
    while (n < 128 && i + n < b.length && b[i + n] !== b[i + n + 1]) n++;
    out.push(n - 1, ...b.subarray(i, i + n));
    i += n;
  }
  out.push(128);
  return Buffer.from(out);
}

/** PNG rows, each with a different filter type in turn (None, Sub, Up, Average, Paeth). */
export function pngRows(b: Buffer, columns: number): Buffer {
  const rows = Math.ceil(b.length / columns);
  const out = Buffer.alloc(rows * (columns + 1));
  const src = Buffer.alloc(rows * columns, 32);
  b.copy(src);
  for (let r = 0; r < rows; r++) {
    const type = r % 5;
    out[r * (columns + 1)] = type;
    for (let c = 0; c < columns; c++) {
      const left = c > 0 ? (src[r * columns + c - 1] as number) : 0;
      const up = r > 0 ? (src[(r - 1) * columns + c] as number) : 0;
      const corner = r > 0 && c > 0 ? (src[(r - 1) * columns + c - 1] as number) : 0;
      const p = left + up - corner;
      const paeth = Math.abs(p - left) <= Math.abs(p - up) && Math.abs(p - left) <= Math.abs(p - corner) ? left : Math.abs(p - up) <= Math.abs(p - corner) ? up : corner;
      const predicted = [0, left, up, (left + up) >> 1, paeth][type] as number;
      out[r * (columns + 1) + 1 + c] = ((src[r * columns + c] as number) - predicted) & 255;
    }
  }
  return out;
}

export function tiffRows(b: Buffer, columns: number): Buffer {
  const out = Buffer.alloc(Math.ceil(b.length / columns) * columns, 32);
  b.copy(out);
  for (let r = 0; r < out.length; r += columns) for (let c = columns - 1; c > 0; c--) out[r + c] = ((out[r + c] as number) - (out[r + c - 1] as number)) & 255;
  return out;
}
