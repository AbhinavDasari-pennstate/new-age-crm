import { readdirSync, readFileSync } from "node:fs";
import { constants, deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { verhoeffCheckDigit } from "../aadhaar";
import { ascii85, flate, hex, lzw, onePage, type Page, pdf, pngRows, runLength, show, tiffRows } from "./fixtures/build";
import { holdsAadhaar, pdfText } from "./pdf-text";

// A made-up number, built here so that no twelve digit number sits in the source.
const NUMBER = "23456789012" + verhoeffCheckDigit("23456789012");
const GROUPS = [NUMBER.slice(0, 4), NUMBER.slice(4, 8), NUMBER.slice(8)];
const SPACED = GROUPS.join(" ");
const LINE = show(`UID ${SPACED}`);

const finds = (bytes: Buffer): boolean => {
  const r = pdfText(bytes);
  expect(r.status).toBe("ok");
  return r.status === "ok" && holdsAadhaar(r);
};
const page = (p: Page, opts?: Parameters<typeof onePage>[1]): Buffer => onePage(p, opts);
const stream = (filter: string, data: Buffer | string, more = "") => ({ content: { dict: `/Filter ${filter}${more}`, data } });
const widen = (s: string): Buffer => Buffer.from(s, "utf16le").swap16();
const wide = (s: string): string => widen(s).toString("hex");

describe("filters", () => {
  const raw = Buffer.from(`${LINE}\n${show("Marks 95 95 95 95 95 95 95 95 95")}`.repeat(1), "latin1");
  it.each<[string, Page]>([
    ["no filter", { content: LINE }],
    ["FlateDecode", stream("/FlateDecode", flate(raw))],
    ["ASCIIHexDecode", stream("/ASCIIHexDecode", hex(raw))],
    ["ASCII85Decode", stream("/ASCII85Decode", ascii85(raw))],
    ["LZWDecode", stream("/LZWDecode", lzw(raw))],
    ["RunLengthDecode", stream("/RunLengthDecode", runLength(raw))],
    ["a chain of filters", stream("[/ASCII85Decode/LZWDecode/FlateDecode]", ascii85(lzw(flate(raw))))],
    ["a PNG predictor", stream("/FlateDecode", flate(pngRows(raw, 16)), "/DecodeParms<</Predictor 15/Columns 16>>")],
    ["a TIFF predictor", stream("/FlateDecode", flate(tiffRows(raw, 16)), "/DecodeParms<</Predictor 2/Columns 16>>")],
    ["a filter list with a parameter list", stream("[/ASCIIHexDecode/FlateDecode]", hex(flate(pngRows(raw, 8))), "/DecodeParms[null<</Predictor 12/Columns 8>>]")],
    ["a flate stream that was cut short", stream("/FlateDecode", flate(raw + " ".repeat(5000)).subarray(0, -6))],
    ["a flate stream with a wrong checksum", stream("/FlateDecode", Buffer.concat([flate(raw).subarray(0, -4), Buffer.alloc(4)]))],
  ])("reads %s", (_name, p) => {
    expect(finds(page(p))).toBe(true);
  });

  it("reads a long LZW stream, past the point where the codes get wider and the table is cleared", () => {
    let words = "";
    for (let i = 0; i < 3000; i++) words += `(item ${(i * 7919) % 10007}) Tj `;
    expect(finds(page(stream("/LZWDecode", lzw(Buffer.from(`BT /F1 9 Tf ${words} ET ${LINE}`)))))).toBe(true);
  });
});

describe("how a number is placed on the page", () => {
  const at = (parts: string[]) => `BT /F1 12 Tf ${parts.map((p, i) => `1 0 0 1 ${10 + i * 40} 700 Tm (${p}) Tj`).join(" ")} ET`;
  it.each<[string, string]>([
    ["digit by digit", `BT /F1 12 Tf ${[...NUMBER].map((d) => `8 0 Td (${d}) Tj`).join(" ")} ET`],
    ["digit by digit, each in its own text object", [...NUMBER].map((d, i) => `BT /F1 12 Tf ${10 + i * 9} 700 Td (${d}) Tj ET`).join("\n")],
    ["digit by digit right after a serial number", at(["Sl 1", ...NUMBER])],
    ["digit by digit between other single digits", at(["7", ...NUMBER, "3"])],
    ["digit by digit along the line, right after another digit", `BT /F1 12 Tf ${[...`7${NUMBER}`].map((d) => `12 0 Td (${d}) Tj`).join(" ")} ET`],
    ["digit by digit along the line, right before other digits", `BT /F1 12 Tf ${[...`${NUMBER}305`].map((d) => `12 0 Td (${d}) Tj`).join(" ")} ET`],
    ["digit by digit with spaces between the groups", `BT /F1 12 Tf ${[...SPACED].map((d) => `8 0 Td (${d}) Tj`).join(" ")} ET`],
    ["across two show operators", `BT /F1 12 Tf (${NUMBER.slice(0, 7)}) Tj 50 0 Td (${NUMBER.slice(7)}) Tj ET`],
    ["in three groups placed one by one", at(GROUPS)],
    ["after a label that ends in a digit", at(["Sl 1", ...GROUPS])],
    ["cut inside one TJ with kerning", `BT /F1 12 Tf [(${NUMBER.slice(0, 3)}) -20 (${NUMBER.slice(3, 9)}) 15 (${NUMBER.slice(9)})] TJ ET`],
    ["with the quote operators", `BT /F1 12 Tf (${NUMBER.slice(0, 6)}) ' 1 2 (${NUMBER.slice(6)}) " ET`],
    ["as a hex string", `BT /F1 12 Tf <${Buffer.from(SPACED).toString("hex")}> Tj ET`],
    ["with octal escapes, nested brackets and a continued line", `BT /F1 12 Tf ((a) \\(\\062${NUMBER.slice(1, 6)}\\\n${NUMBER.slice(6)}) Tj ET`],
    ["after an inline image whose bytes hold a bracket", `BI /W 4 /H 1 /CS /G /BPC 8 ID ((<[ EI\n${LINE}`],
    ["inside marked content as ActualText", `/Span <</ActualText (${SPACED})>> BDC (x) Tj EMC`],
  ])("finds it %s", (_name, content) => {
    expect(finds(page({ content }))).toBe(true);
  });

  it("finds a number split over two content streams of one page", () => {
    const bytes = pdf([
      "<</Type/Catalog/Pages 2 0 R>>",
      "<</Type/Pages/Kids[3 0 R]/Count 1>>",
      "<</Type/Page/Parent 2 0 R/Resources<</Font<</F1 4 0 R>>>>/Contents 7 0 R>>",
      "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
      { dict: "", data: `BT /F1 12 Tf (${NUMBER.slice(0, 5)}) Tj` },
      { dict: "", data: `(${NUMBER.slice(5)}) Tj ET` },
      "[5 0 R 6 0 R]",
    ]);
    expect(finds(bytes)).toBe(true);
  });

  it("goes by the stated length, so an 'endstream' written in the text does not cut the page off", () => {
    expect(finds(page({ content: `${show("endstream")}\n${LINE}` }))).toBe(true);
  });

  it("follows a length kept in another object", () => {
    const content = `${show("endstream")}\n${LINE}`;
    expect(finds(page({ content: { dict: "/Length 6 0 R", data: content }, more: [String(content.length)] }))).toBe(true);
  });
});

describe("fonts", () => {
  const cmap = (body: string) => ({ dict: "/Filter/FlateDecode", data: flate(`/CIDInit /ProcSet findresource begin 12 dict begin begincmap ${body} endcmap end end`) });
  const type0 = (toUnicode: string) => `<</Type/Font/Subtype/Type0/BaseFont/X/Encoding/Identity-H/DescendantFonts[]${toUnicode}>>`;
  const codes = (s: string, base: number) => [...s].map((c) => (base + (c === " " ? 10 : Number(c))).toString(16).padStart(4, "0")).join("");
  const shown = (h: string) => `BT /F1 12 Tf <${h}> Tj ET`;

  it.each<[string, string]>([
    ["bfchar", `11 beginbfchar ${Array.from({ length: 10 }, (_, d) => `<00${(0x40 + d).toString(16)}> <003${d}>`).join(" ")} <004a> <0020> endbfchar`],
    ["a bfrange with a start", `2 beginbfrange <0040> <0049> <0030> <004a> <004a> <0020> endbfrange`],
    ["a bfrange with a list", `1 beginbfrange <0040> <004a> [${Array.from({ length: 10 }, (_, d) => `<003${d}>`).join(" ")} <0020>] endbfrange`],
  ])("maps glyph numbers with %s", (_name, body) => {
    const p = { content: shown(codes(SPACED, 0x40)), font: type0("/ToUnicode 6 0 R"), more: [cmap(`1 begincodespacerange <0000> <ffff> endcodespacerange ${body}`)] };
    expect(finds(page(p))).toBe(true);
  });

  it("maps one byte codes through a ToUnicode map", () => {
    const content = shown([...NUMBER].map((d) => (0x61 + Number(d)).toString(16)).join(""));
    const p = { content, font: "<</Type/Font/Subtype/TrueType/BaseFont/X/ToUnicode 6 0 R>>", more: [cmap("1 begincodespacerange <00> <ff> endcodespacerange 1 beginbfrange <61> <6a> <0030> endbfrange")] };
    expect(finds(page(p))).toBe(true);
  });

  it("reads Devanagari digits from the map", () => {
    const p = { content: shown(codes(SPACED, 0x40)), font: type0("/ToUnicode 6 0 R"), more: [cmap("2 beginbfrange <0040> <0049> <0966> <004a> <004a> <0020> endbfrange")] };
    expect(finds(page(p))).toBe(true);
  });

  it.each(["zero one two three four five six seven eight nine", "uni0030 uni0031 uni0032 uni0033 uni0034 uni0035 uni0036 uni0037 uni0038 uni0039", "zero.tf one.tf two.tf three.tf four.tf five.tf six.tf seven.tf eight.tf nine.tf"])(
    "reads a simple font's own encoding by its glyph names (%s)",
    (names) => {
      const font = `<</Type/Font/Subtype/Type3/Encoding<</Differences[65 ${names.split(" ").map((n) => `/${n}`).join("")}]>>>>`;
      const content = shown([...NUMBER].map((d) => (65 + Number(d)).toString(16)).join(""));
      expect(finds(page({ content, font }))).toBe(true);
    },
  );

  it("takes the low byte of two byte codes that have no map", () => {
    // Glyph numbers whose high byte is not zero: only the low byte spells anything.
    const low = [...SPACED].map((c) => `12${c.charCodeAt(0).toString(16)}`).join("");
    expect(finds(page({ content: shown(low), font: type0("") }))).toBe(true);
    expect(finds(page({ content: shown(wide(SPACED)), font: type0("") }))).toBe(true);
  });

  it("reads the dashes that are not ASCII, in a page and in a string outside it", () => {
    expect(finds(page({ content: show(GROUPS.join("\\226")) }))).toBe(true);
    expect(finds(page({ content: "", more: [`<</V(${GROUPS.join("\\205")})>>`] }))).toBe(true);
  });

  it("uses plain bytes, and the low byte, when the font cannot be found", () => {
    expect(finds(page({ content: `BT /Gone 12 Tf (${SPACED}) Tj ET` }))).toBe(true);
    expect(finds(page({ content: `BT /Gone 12 Tf <${wide(SPACED)}> Tj ET` }))).toBe(true);
  });

  it("goes back to the outer font after Q", () => {
    const font = type0("/ToUnicode 6 0 R");
    const content = `BT /F1 12 Tf q /Plain 9 Tf (x) Tj Q <${codes(SPACED, 0x40)}> Tj ET`;
    const more = [cmap("2 beginbfrange <0040> <0049> <0030> <004a> <004a> <0020> endbfrange"), "<</Type/Font/Subtype/Type1/BaseFont/Y>>"];
    expect(finds(page({ content, font, resources: "/XObject<<>>", more }))).toBe(true);
  });

  it("takes a font set by a graphics state", () => {
    const content = `BT /GS1 gs <${codes(SPACED, 0x40)}> Tj ET`;
    const more = [cmap("2 beginbfrange <0040> <0049> <0030> <004a> <004a> <0020> endbfrange")];
    expect(finds(page({ content, font: type0("/ToUnicode 6 0 R"), resources: "/ExtGState<</GS1<</Font[4 0 R 12]>>>>", more }))).toBe(true);
  });

  it("takes resources from the page tree when the page has none", () => {
    const bytes = pdf([
      "<</Type/Catalog/Pages 2 0 R>>",
      "<</Type/Pages/Kids[3 0 R]/Count 1/Resources<</Font<</F1 4 0 R>>>>>>",
      "<</Type/Page/Parent 2 0 R/Contents 5 0 R>>",
      type0("/ToUnicode 6 0 R"),
      { dict: "", data: shown(codes(SPACED, 0x40)) },
      cmap("2 beginbfrange <0040> <0049> <0030> <004a> <004a> <0020> endbfrange"),
    ]);
    expect(finds(bytes)).toBe(true);
  });
});

describe("forms, strings outside the page, and objects", () => {
  const form = (data: string, resources = "<<>>") => ({ dict: `/Type/XObject/Subtype/Form/BBox[0 0 100 100]/Resources${resources}`, data });

  it("reads a form drawn inside another form", () => {
    const more = [form("/Inner Do", "<</XObject<</Inner 7 0 R>>>>"), form(LINE, "<</Font<</F1 4 0 R>>>>")];
    expect(finds(page({ content: "/Outer Do", resources: "/XObject<</Outer 6 0 R>>", more }))).toBe(true);
  });

  it("gives a form with no resources of its own the fonts of the page that draws it", () => {
    const font = "<</Type/Font/Subtype/Type3/Encoding<</Differences[65/zero/one/two/three/four/five/six/seven/eight/nine]>>>>";
    const letters = [...NUMBER].map((d) => String.fromCharCode(65 + Number(d))).join("");
    const more = [{ dict: "/Type/XObject/Subtype/Form", data: `BT /F1 9 Tf (${letters}) Tj ET` }];
    expect(finds(page({ content: "/Fm Do", font, resources: "/XObject<</Fm 6 0 R>>", more }))).toBe(true);
  });

  it("returns from a form that draws itself", () => {
    const more = [form(`/Me Do ${LINE} /Me Do`, "<</Font<</F1 4 0 R>>/XObject<</Me 6 0 R>>>>")];
    expect(finds(page({ content: "/Me Do", resources: "/XObject<</Me 6 0 R>>", more }))).toBe(true);
  });

  it.each<[string, Page]>([
    ["a form field value", { content: "", more: [`<</FT/Tx/T(uid)/V(${SPACED})>>`] }],
    ["three form fields, one group each", { content: "", more: GROUPS.map((g, i) => `<</FT/Tx/T(uid${i})/V(${g})>>`) }],
    ["an annotation", { content: "", page: "/Annots[6 0 R]", more: [`<</Type/Annot/Subtype/Text/Contents(my number ${SPACED})>>`] }],
    ["a bookmark", { content: "", more: [`<</Title(${SPACED})/Parent 1 0 R>>`] }],
    ["the document information", { content: "", more: [`<</Author(${SPACED})>>`] }],
    ["XMP metadata", { content: "", more: [{ dict: "/Type/Metadata/Subtype/XML", data: `<?xpacket?><x:xmpmeta><dc:title>${SPACED}</dc:title></x:xmpmeta>` }] }],
    ["an XFA form's data", { content: "", more: [{ dict: "/Filter/FlateDecode", data: flate(`<xfa:data><uid>${NUMBER}</uid></xfa:data>`) }] }],
    ["XML that starts with a byte order mark", { content: "", more: [{ dict: "", data: `\xef\xbb\xbf<xfa:data><uid>${NUMBER}</uid></xfa:data>` }] }],
    ["an attached file", { content: "", more: [{ dict: "/Type/EmbeddedFile", data: `uid,${NUMBER}\n` }] }],
    ["a UTF-16 string", { content: "", more: [`<</V<feff${wide(SPACED)}>>>`] }],
    ["a UTF-16 string in Devanagari digits", { content: "", more: [`<</V<feff${wide(SPACED.replace(/[0-9]/g, (d) => String.fromCharCode(0x966 + Number(d))))}>>>`] }],
    ["a UTF-8 string", { content: "", more: [`<</V<efbbbf${Buffer.from(SPACED).toString("hex")}>>>`] }],
  ])("finds it in %s", (_name, p) => {
    expect(finds(page(p))).toBe(true);
  });

  it("opens an object stream", () => {
    const one = `<</FT/Tx/V(${SPACED})>>`;
    const two = "<</Type/Catalog/Pages 2 0 R>>";
    const head = `9 0 10 ${one.length + 1} `;
    const body = flate(`${head}${one} ${two}`);
    const more = [{ dict: `/Type/ObjStm/N 2/First ${head.length}/Filter/FlateDecode`, data: body }];
    expect(finds(page({ content: "", more }))).toBe(true);
  });

  it("finds it with no cross-reference table, a wrong one, and junk before the header", () => {
    expect(finds(page({ content: LINE }, { after: "" }))).toBe(true);
    expect(finds(page({ content: LINE }, { after: "xref\n0 1\n0000000009 00000 n \ntrailer\n<</Root 9 0 R>>\nstartxref\n999999\n%%EOF" }))).toBe(true);
    expect(finds(page({ content: LINE }, { before: "junk ( << [ ".repeat(40) }))).toBe(true);
  });

  it("leaves out the file's identifier and a signature's bytes", () => {
    const sig = `<</Type/Sig/Filter/Adobe.PPKLite/SubFilter/adbe.pkcs7.detached/ByteRange[0 1 2 3]/Contents(${SPACED})>>`;
    const bytes = page({ content: show("Marks"), more: [sig] }, { after: `trailer\n<</Root 1 0 R/ID[(${SPACED})(${SPACED})]>>` });
    expect(finds(bytes)).toBe(false);
  });

  it("leaves out the identifiers XMP metadata makes at random", () => {
    const id = `uuid:1a2b3c4d-${GROUPS.join("-")}-abcdefabcdef`;
    const more = [{ dict: "/Type/Metadata/Subtype/XML", data: `<?xpacket?><x:xmpmeta><xmpMM:DocumentID>${id}</xmpMM:DocumentID></x:xmpmeta>` }];
    expect(finds(page({ content: show("Marks"), more }))).toBe(false);
  });

  it("does not take a page that starts with a hex string for XML", () => {
    const form = { dict: "/Subtype/Form", data: `<${Buffer.from(SPACED).toString("hex")}> Tj /Span <</MCID 0>> BDC EMC` };
    expect(finds(page({ content: "", more: [form] }))).toBe(true);
  });

  it("keeps separate strings apart, so three years in three titles are not a number", () => {
    const more = ["<</Title(2022)>>", "<</Title(2023)>>", "<</Title(2024)>>"];
    expect(finds(page({ content: "", more }))).toBe(false);
  });
});

describe("what it cannot read", () => {
  const status = (bytes: Buffer | Uint8Array) => pdfText(bytes).status;

  it("says locked for any encryption, in a trailer or a cross-reference stream", () => {
    expect(status(page({ content: LINE }, { after: "trailer\n<</Root 1 0 R/Encrypt 9 0 R>>" }))).toBe("locked");
    expect(status(page({ content: LINE, more: [{ dict: "/Type/XRef/Encr#79pt 9 0 R/W[1 1 1]", data: "x" }] }))).toBe("locked");
  });

  it("says unreadable for no objects, no page, or a page whose content will not decode", () => {
    expect(status(Buffer.from("%PDF-1.7\nnothing here"))).toBe("unreadable");
    expect(status(pdf(["<</Type/Catalog>>"]))).toBe("unreadable");
    expect(status(page(stream("/FlateDecode", "not flate at all")))).toBe("unreadable");
    expect(status(page(stream("/NoSuchDecode", LINE)))).toBe("unreadable");
    const whole = page(stream("/FlateDecode", flate(LINE)));
    expect(status(whole.subarray(0, whole.indexOf("5 0 obj")))).toBe("unreadable");
  });

  it("says unreadable when one page of two will not decode, or is not there", () => {
    const two = (second: string | { dict: string; data: string | Buffer }) => pdf([
      "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R 4 0 R]/Count 2>>",
      "<</Type/Page/Parent 2 0 R/Contents 5 0 R>>", "<</Type/Page/Parent 2 0 R/Contents 6 0 R>>", { dict: "", data: "BT (Page one) Tj ET" }, second,
    ]);
    expect(status(two({ dict: "", data: LINE }))).toBe("ok");
    const damaged = flate(LINE.repeat(50));
    damaged.fill(0xff, damaged.length >> 1);
    expect(status(two({ dict: "/Filter/FlateDecode", data: damaged }))).toBe("unreadable");
    expect(status(two("null"))).toBe("unreadable");
  });

  it("skips one broken stream when others decode", () => {
    const form = { dict: "/Subtype/Form/Filter/FlateDecode", data: "broken" };
    expect(status(page({ content: LINE, more: [form] }))).toBe("ok");
  });

  it("takes a page with no content at all", () => {
    expect(status(pdf(["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]>>", "<</Type/Page/Parent 2 0 R>>"]))).toBe("ok");
  });
});

describe("hostile files", () => {
  const quick = (bytes: Buffer, want: "ok" | "unreadable") => {
    const from = performance.now();
    expect(pdfText(bytes).status).toBe(want);
    expect(performance.now() - from).toBeLessThan(3000);
  };

  it("stops a zip bomb, one big or many small", () => {
    quick(page(stream("/FlateDecode", flate(Buffer.alloc(200 * 1024 * 1024)))), "unreadable");
    const bomb = { dict: "/Subtype/Form/Filter/FlateDecode", data: flate(Buffer.alloc(1024 * 1024, " ")) };
    quick(page({ content: LINE, more: Array.from({ length: 80 }, () => bomb) }), "unreadable");
  });

  it("does not look inside a longer number written as one string", () => {
    expect(finds(page({ content: show(`Roll 7${NUMBER}3`) }))).toBe(false);
  });

  it("counts a stream that inflates a long way and then breaks", () => {
    const bomb = deflateRawSync(Buffer.alloc(60 * 1024 * 1024), { finishFlush: constants.Z_SYNC_FLUSH });
    const broken = Buffer.concat([Buffer.from([0x78, 0x9c]), bomb, Buffer.from([0x07, 0xff, 0xff])]);
    quick(page({ content: LINE, more: Array.from({ length: 150 }, () => ({ dict: "/Subtype/Form/Filter/FlateDecode", data: broken })) }), "unreadable");
  });

  it("stops bombs in the other filters", () => {
    quick(page(stream("[/FlateDecode/RunLengthDecode]", flate(Buffer.alloc(2 * 1024 * 1024, Buffer.from([129, 32]))))), "unreadable");
    quick(page(stream("[/FlateDecode/ASCII85Decode]", flate(Buffer.alloc(20 * 1024 * 1024, "z")))), "unreadable");
  });

  it("stops at 20,000 objects, also inside an object stream", () => {
    quick(page({ content: LINE, more: Array.from({ length: 20_001 }, () => "1") }), "unreadable");
    quick(page({ content: LINE, more: [{ dict: "/Type/ObjStm/N 100000/First 0", data: "1 0 ".repeat(100_000) }] }), "unreadable");
  });

  // Each of these has a page, so that only the limit under test can make it unreadable.
  const withPage = (tail: string) => Buffer.from(`%PDF-1.7\n7 0 obj <</Type/Page>> endobj\n${tail}`, "latin1");

  it("stops at a million values", () => {
    quick(withPage(`1 0 obj [ ${"1 ".repeat(2_000_000)}] endobj`), "unreadable");
  });

  it("does not parse one long tail once for every object", () => {
    quick(withPage(`${"1 0 obj (".repeat(2000)}${"x".repeat(4_000_000)}`), "unreadable");
  });

  it("does not read one shared span once for every stream", () => {
    quick(withPage(`${"1 0 obj <</Filter/A85>> stream\n".repeat(2000)}${" ".repeat(4_000_000)}endstream`), "unreadable");
  });

  it("stops at more map entries than any set of fonts has", () => {
    const map = { dict: "/Filter/FlateDecode", data: flate(`beginbfrange ${"<0000> <ffff> <0041> ".repeat(8)}endbfrange`) };
    quick(page({ content: show("a"), font: "<</Type/Font/ToUnicode 6 0 R>>", more: [map] }), "unreadable");
  });

  it.each(["1 0 obj <<>> (", "1 0 obj <<>> %", "1 0 obj 5 (", "1 0 obj 5 %", "1 0 obj 5 <"])("does not look ahead over the rest of the file from every '%s'", (unit) => {
    const from = performance.now();
    pdfText(Buffer.from(`%PDF-1.7\n${unit.repeat(19_000)}${"x".repeat(8_000_000)}`));
    expect(performance.now() - from).toBeLessThan(3000);
  });

  it("keeps what one code can stand for short, in a map or a glyph name", () => {
    const content = `BT /F1 1 Tf (${"a".repeat(400_000)}) Tj ET`;
    const map = { dict: "/Filter/FlateDecode", data: flate(`1 beginbfchar <61> <${"0041".repeat(100_000)}> endbfchar`) };
    const named = `<</Type/Font/Encoding<</Differences[97/uni${"0041".repeat(100_000)}]>>>>`;
    quick(page({ content, font: "<</Type/Font/ToUnicode 6 0 R>>", more: [map] }), "unreadable");
    quick(page({ content, font: named }), "ok");
  });


  it("stops a flood of empty strings, shown or left waiting", () => {
    quick(page(stream("/FlateDecode", flate(`BT ${"()Tj ".repeat(2_000_000)} ET`))), "unreadable");
    quick(page(stream("/FlateDecode", flate("() ".repeat(4_000_000)))), "unreadable");
  });

  it("stops a ToUnicode map that never ends", () => {
    const map = { dict: "/Filter/FlateDecode", data: flate(`beginbfchar ${"<0041> <0042> ".repeat(2_000_000)}`) };
    quick(page({ content: show("a"), font: "<</Type/Font/ToUnicode 6 0 R>>", more: [map] }), "unreadable");
  });

  it("reads a list of glyph names once, however many fonts share it", () => {
    const names = Array.from({ length: 5000 }, (_, i) => `/F${i} ${9 + i} 0 R`).join("");
    const content = Array.from({ length: 5000 }, (_, i) => `/F${i} 1 Tf`).join(" ");
    const fonts = Array.from({ length: 5000 }, () => "<</Type/Font/Encoding<</Differences 6 0 R>>>>");
    const bytes = pdf([
      "<</Type/Catalog>>",
      `<</Type/Page/Resources<</Font<<${names}>>>>/Contents 3 0 R>>`,
      { dict: "", data: content },
      "null",
      "null",
      `[0 ${"/one ".repeat(200_000)}]`,
      "null",
      "null",
      ...fonts,
    ]);
    quick(bytes, "ok");
  });

  it("reads a list of contents once, however many pages share it", () => {
    const pages = Array.from({ length: 5000 }, () => "<</Type/Page/Contents 2 0 R>>");
    quick(pdf(["<</Type/Catalog>>", `[${"3 0 R ".repeat(200_000)}]`, { dict: "", data: LINE }, ...pages]), "ok");
  });

  it("reads a list of forms once, however many resources share it", () => {
    const xobjects = `<<${Array.from({ length: 100_000 }, (_, i) => `/X${i} 1 0 R`).join("")}>>`;
    const pages = Array.from({ length: 5000 }, () => "<</Type/Page/Resources<</XObject 2 0 R>>>>");
    quick(pdf(["<</Type/Catalog>>", xobjects, ...pages]), "ok");
  });

  it("stops when there is more text than any document holds", () => {
    quick(page(stream("/FlateDecode", flate(`BT /F1 9 Tf ${"(aaaaaaaaaaaaaaaaaaaa) Tj ".repeat(100_000)} ET`))), "unreadable");
  });

  it.each(["[", "(", "<<", "<", "(\\", "%", "/", ")", "]>>"])("returns for a megabyte of %s, in an object and in a page", (mark) => {
    const lots = mark.repeat(Math.ceil((1024 * 1024) / mark.length));
    for (const bytes of [page({ content: lots }), page({ content: LINE, more: [lots] })]) {
      const from = performance.now();
      pdfText(bytes);
      expect(performance.now() - from).toBeLessThan(3000);
    }
  });

  it("never throws, whatever is cut out of or flipped in the samples", () => {
    const folder = new URL("./fixtures/", import.meta.url);
    const samples = readdirSync(folder)
      .filter((n) => n.endsWith(".pdf"))
      .map((n) => readFileSync(new URL(n, folder)));
    let seed = 20261222;
    const next = (below: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return Math.floor((seed / 0x1_0000_0000) * below);
    };
    const from = performance.now();
    for (let round = 0; round < 400; round++) {
      let bytes = Buffer.from(samples[round % samples.length] as Buffer);
      if (round % 3 === 0) bytes = bytes.subarray(0, next(bytes.length));
      else if (round % 3 === 1) {
        const at = next(bytes.length);
        bytes = Buffer.concat([bytes.subarray(0, at), bytes.subarray(at + next(400))]);
      }
      for (let flips = next(8); flips >= 0; flips--) if (bytes.length > 0) bytes[next(bytes.length)] = next(256);
      expect(["ok", "locked", "unreadable"]).toContain(pdfText(bytes).status);
    }
    expect(performance.now() - from).toBeLessThan(5000);
  });
});
