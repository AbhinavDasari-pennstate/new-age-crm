import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { verhoeffCheckDigit } from "../aadhaar";
import { checkFile } from "./check";
import { flate, onePage, pdf, show } from "./fixtures/build";
import { MAX_BYTES } from "./types";

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
type Declared = Parameters<typeof checkFile>[1];
const check = (bytes: Buffer, declared: Partial<Declared> = {}) =>
  checkFile(bytes, { sha256: sha(bytes), sizeBytes: bytes.length, contentType: "application/pdf", ...declared });
const refused = (note: string) => ({ ok: false, note });
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("JFIF picture bytes")]);
const NUMBER = "23456789012" + verhoeffCheckDigit("23456789012");

const folder = new URL("./fixtures/", import.meta.url);
const samples = readdirSync(folder).filter((n) => n.endsWith(".pdf"));
const sample = (name: string) => readFileSync(new URL(name, folder));

describe("the sample PDFs from three producers", () => {
  it("has all ten", () => {
    expect(samples).toHaveLength(10);
  });

  it.each(samples.filter((n) => n.includes("aadhaar")))("refuses %s", (name) => {
    expect(check(sample(name))).toEqual(refused("aadhaar"));
  });

  it("passes an ordinary marksheet and says what it is", () => {
    const bytes = sample("chromium-marksheet.pdf");
    expect(check(bytes)).toEqual({ ok: true, sha256: sha(bytes), contentType: "application/pdf" });
  });

  it.each(samples.filter((n) => n.includes("locked")))("says %s is locked", (name) => {
    expect(check(sample(name))).toEqual(refused("locked"));
  });
});

describe("what was declared", () => {
  const ok = onePage({ content: show("Marks 95") });

  it("refuses an empty file, one over the limit, and a size or digest that differs", () => {
    expect(check(Buffer.alloc(0))).toEqual(refused("changed"));
    expect(check(Buffer.concat([ok, Buffer.alloc(MAX_BYTES + 1 - ok.length, " ")]))).toEqual(refused("changed"));
    expect(check(ok, { sizeBytes: ok.length + 1 })).toEqual(refused("changed"));
    expect(check(ok, { sha256: sha(jpeg) })).toEqual(refused("changed"));
  });

  it("takes a file of exactly the limit", () => {
    expect(check(Buffer.concat([ok, Buffer.alloc(MAX_BYTES - ok.length, " ")]))).toMatchObject({ ok: true });
  });

  it("checks the declaration before the kind of file", () => {
    expect(check(Buffer.from("hello"), { sizeBytes: 1 })).toEqual(refused("changed"));
  });

  it("refuses anything that is neither a PDF nor a JPEG", () => {
    expect(check(Buffer.from("PK\x03\x04 a zip"))).toEqual(refused("wrong_type"));
    expect(check(Buffer.concat([Buffer.alloc(1025, " "), ok]))).toEqual(refused("wrong_type"));
  });

  it("finds a header that starts within the first 1024 bytes", () => {
    expect(check(Buffer.concat([Buffer.alloc(1023, " "), ok]))).toMatchObject({ ok: true });
  });

  it("refuses a file that is not what was declared", () => {
    expect(check(jpeg)).toEqual(refused("wrong_type"));
    expect(check(ok, { contentType: "image/jpeg" })).toEqual(refused("wrong_type"));
    expect(check(ok, { contentType: "image/png" })).toEqual(refused("wrong_type"));
  });

  it("takes a JPEG as it is, since a picture has no text to read", () => {
    expect(check(jpeg, { contentType: "image/jpeg" })).toEqual({ ok: true, sha256: sha(jpeg), contentType: "image/jpeg" });
  });
});

describe("what is inside a PDF", () => {
  it("says unreadable when it cannot be read", () => {
    expect(check(Buffer.from("%PDF-1.7\n"))).toEqual(refused("unreadable"));
    expect(check(onePage({ content: { dict: "/Filter/FlateDecode", data: flate(Buffer.alloc(100 * 1024 * 1024)) } }))).toEqual(refused("unreadable"));
  });

  it("passes a date with its time and a roll number", () => {
    const content = `${show("Issued 20261222103000")} ${show("Roll No 23456789")} ${show("Date of birth 01/02/2008")}`;
    expect(check(onePage({ content }))).toMatchObject({ ok: true });
  });

  it("refuses a number in the text, and says nothing from the file back", () => {
    const bytes = pdf(["<</Type/Page>>", `<</V(${NUMBER})/T(secret name)>>`]);
    const result = check(bytes);
    expect(result).toEqual(refused("aadhaar"));
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  it("reads the largest sample and a 10 MB PDF well inside the worker's time", () => {
    const largest = samples.map(sample).sort((a, b) => b.length - a.length)[0] as Buffer;
    let from = performance.now();
    check(largest);
    const small = performance.now() - from;

    // Twenty pages of ruled tables with a little text each, not compressed, just under the limit.
    const row = `${"10 10 m 500 10 l S 10 10 m 10 700 l S ".repeat(6)}BT /F1 9 Tf 20 20 Td (Subject 95) Tj ET\n`;
    const content = row.repeat(Math.floor((MAX_BYTES - 20_000) / 20 / row.length));
    const kids = Array.from({ length: 20 }, (_, i) => `${3 + i} 0 R`).join(" ");
    const big = pdf([
      "<</Type/Catalog/Pages 2 0 R>>",
      `<</Type/Pages/Kids[${kids}]>>`,
      ...Array.from({ length: 20 }, (_, i) => `<</Type/Page/Parent 2 0 R/Contents ${23 + i} 0 R>>`),
      ...Array.from({ length: 20 }, () => ({ dict: "", data: content })),
    ]);
    expect(big.length).toBeGreaterThan(MAX_BYTES - 100_000);
    from = performance.now();
    expect(check(big)).toMatchObject({ ok: true });
    const large = performance.now() - from;
    console.info(`largest sample ${largest.length} bytes in ${small.toFixed(0)} ms; ${big.length} bytes in ${large.toFixed(0)} ms`);
    expect(large).toBeLessThan(3000);
  });
});
