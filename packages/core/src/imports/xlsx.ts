import { inflateRawSync } from "node:zlib";

// A minimal XLSX reader for fair and partner sheets: the first worksheet as rows of text. An .xlsx file is a zip of XML parts;
// this reads the zip's central directory, unpacks the parts it needs (the workbook, its relationships, the shared strings and
// the first sheet) and pulls the cells out of the sheet XML. No formulas are evaluated (the cached value is read) and no
// styles are read, so a date cell arrives as its day number, which the date of birth reader understands.
//
// What a hostile file can do is bounded: an entry may not declare or unpack to more than MAX_PART bytes, the archive may not
// hold more than MAX_ENTRIES entries, and a cell may not sit past MAX_ROW or MAX_COL. XML entities other than the five
// predefined and numeric ones are not expanded (there is no DTD processing at all).

const MAX_PART = 24 * 1024 * 1024;
const MAX_ENTRIES = 2000;
const MAX_ROW = 100_000;
const MAX_COL = 200;

type Entry = { name: string; method: number; compSize: number; size: number; offset: number };

function entries(b: Buffer): Entry[] {
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (b.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("not an xlsx file: no archive directory");
  const count = b.readUInt16LE(eocd + 10);
  let at = b.readUInt32LE(eocd + 16);
  if (count > MAX_ENTRIES) throw new Error("too large: too many parts");
  const out: Entry[] = [];
  for (let n = 0; n < count; n++) {
    if (at + 46 > b.length || b.readUInt32LE(at) !== 0x02014b50) throw new Error("not an xlsx file: damaged archive directory");
    const nameLen = b.readUInt16LE(at + 28);
    const extraLen = b.readUInt16LE(at + 30);
    const commentLen = b.readUInt16LE(at + 32);
    out.push({
      name: b.toString("utf8", at + 46, at + 46 + nameLen),
      method: b.readUInt16LE(at + 10),
      compSize: b.readUInt32LE(at + 20),
      size: b.readUInt32LE(at + 24),
      offset: b.readUInt32LE(at + 42),
    });
    at += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function unpack(b: Buffer, e: Entry): string {
  if (e.size > MAX_PART) throw new Error("too large: a part of the file would unpack past the limit");
  if (e.offset + 30 > b.length || b.readUInt32LE(e.offset) !== 0x04034b50) throw new Error("not an xlsx file: damaged part");
  const start = e.offset + 30 + b.readUInt16LE(e.offset + 26) + b.readUInt16LE(e.offset + 28);
  const raw = b.subarray(start, start + e.compSize);
  if (e.method === 0) return raw.toString("utf8");
  if (e.method !== 8) throw new Error("not an xlsx file: unknown compression");
  try {
    return inflateRawSync(raw, { maxOutputLength: MAX_PART }).toString("utf8");
  } catch (err) {
    if (err instanceof RangeError) throw new Error("too large: a part of the file unpacks past the limit", { cause: err });
    throw new Error("not an xlsx file: a part will not unpack", { cause: err });
  }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s: string): string =>
  s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e: string) => {
    if (e.startsWith("#x")) return String.fromCodePoint(parseInt(e.slice(2), 16));
    if (e.startsWith("#")) return String.fromCodePoint(Number(e.slice(1)));
    return ENTITIES[e] as string;
  });

/** The text of every <t> in a fragment, leaving out phonetic runs (<rPh>), which are not part of the cell's value. */
function texts(xml: string): string {
  const clean = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
  let out = "";
  for (const m of clean.matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)) out += decode(m[1] ?? "");
  return out;
}

const attr = (tag: string, name: string): string | undefined => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];

function colIndex(letters: string): number {
  let n = 0;
  for (const c of letters) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}

export function readXlsx(bytes: Uint8Array): string[][] {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.length < 22 || b.readUInt16LE(0) !== 0x4b50) throw new Error("not an xlsx file");
  const parts = new Map(entries(b).map((e) => [e.name, e]));
  const read = (name: string): string | null => {
    const e = parts.get(name);
    return e ? unpack(b, e) : null;
  };

  // A workbook that counts days from 1904 (older Mac Excel) would have every date read four years early, a minor as an adult. Refused whole.
  const book = read("xl/workbook.xml");
  if (book && /<workbookPr\b[^>]*\bdate1904\s*=\s*"(?:1|true)"/i.test(book)) throw new Error("not supported: the workbook uses the 1904 date system");

  const shared: string[] = [];
  const sst = read("xl/sharedStrings.xml");
  if (sst) for (const m of sst.matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)) shared.push(texts(m[1] ?? ""));

  // The first sheet in the workbook's own order, through its relationship; the lowest numbered sheet file if that fails.
  let sheetPath: string | null = null;
  const wb = book;
  const rels = read("xl/_rels/workbook.xml.rels");
  if (wb && rels) {
    const rid = /<sheet\b[^>]*>/.exec(wb)?.[0];
    const id = rid ? (attr(rid, "r:id") ?? attr(rid, "id")) : undefined;
    for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
      if (id && attr(m[0], "Id") === id) {
        const target = attr(m[0], "Target") ?? "";
        sheetPath = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
      }
    }
  }
  if (!sheetPath || !parts.has(sheetPath)) sheetPath = [...parts.keys()].filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((x, y) => x.length - y.length || x.localeCompare(y))[0] ?? null;
  if (!sheetPath) throw new Error("not an xlsx file: no worksheet");
  const xml = read(sheetPath) as string;

  const sparse = new Map<number, Map<number, string>>();
  let top = -1;
  let autoRow = 0;
  for (const row of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const given = attr(row[1] as string, "r");
    const rowNo = given ? Number(given) - 1 : autoRow;
    autoRow = rowNo + 1;
    if (!Number.isInteger(rowNo) || rowNo < 0 || rowNo >= MAX_ROW) continue;
    let autoCol = 0;
    for (const c of (row[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attr(c[1] as string, "r");
      const m = ref ? /^([A-Z]+)\d+$/.exec(ref) : null;
      const col = m ? colIndex(m[1] as string) : autoCol;
      autoCol = col + 1;
      if (col < 0 || col >= MAX_COL) continue;
      const type = attr(c[1] as string, "t");
      const body = c[2] ?? "";
      const v = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let value: string;
      if (type === "s") value = v === undefined ? "" : (shared[Number(v)] ?? "");
      else if (type === "inlineStr") value = texts(/<is\b[^>]*>([\s\S]*?)<\/is>/.exec(body)?.[1] ?? "");
      else if (type === "b") value = v === "1" ? "TRUE" : "FALSE";
      else value = v === undefined ? "" : decode(v);
      if (value === "") continue;
      const cells = sparse.get(rowNo) ?? new Map<number, string>();
      cells.set(col, value);
      sparse.set(rowNo, cells);
      top = Math.max(top, rowNo);
    }
  }
  const out: string[][] = [];
  for (let r = 0; r <= top; r++) {
    const cells = sparse.get(r);
    if (!cells) {
      out.push([]);
      continue;
    }
    const width = Math.max(...cells.keys()) + 1;
    out.push(Array.from({ length: width }, (_, c) => cells.get(c) ?? ""));
  }
  return out;
}
