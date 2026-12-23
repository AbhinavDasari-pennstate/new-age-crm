import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONTENT_TYPES, DIGILOCKER_TYPES, DOCUMENT_TYPES, LINK_SECONDS, MAX_BYTES, PART_BYTES, SCAN_NOTES, SCAN_STATUSES } from "./types";

// The lists live twice, here and in the table's check constraints. This reads the constraints so they cannot drift.
const sql = (name: string): string => readFileSync(new URL(`../../../../supabase/migrations/${name}`, import.meta.url), "utf8");
const tables = sql("20261222070000_r2_tables.sql");
const documents = sql("20261223200000_r2_documents.sql");

const list = (source: string, after: string): string[] => {
  const from = source.indexOf(after);
  expect(from, after).toBeGreaterThanOrEqual(0);
  const open = source.indexOf(" in (", from);
  return [...source.slice(open, source.indexOf(")", open)).matchAll(/'([^']*)'/g)].map((m) => m[1] as string);
};

describe("document types, statuses and notes", () => {
  it("matches the document type constraint", () => {
    expect([...DOCUMENT_TYPES]).toEqual(list(tables, "doc_type text not null check"));
  });
  it("matches the scan status constraint as the newest migration leaves it", () => {
    expect([...SCAN_STATUSES]).toEqual(list(documents, "add constraint documents_scan_status_check"));
  });
  it("matches the scan note constraint", () => {
    expect([...SCAN_NOTES]).toEqual(list(documents, "add column scan_note text check"));
  });
  it("offers DigiLocker only the four types the design names, all of them document types", () => {
    expect([...DIGILOCKER_TYPES]).toEqual(["class_10", "class_12", "category_certificate", "income_certificate"]);
    for (const t of DIGILOCKER_TYPES) expect(DOCUMENT_TYPES).toContain(t);
  });
  it("keeps the sizes and times of the design", () => {
    expect([MAX_BYTES, PART_BYTES, LINK_SECONDS]).toEqual([10485760, 5242880, 60]);
    expect([...CONTENT_TYPES]).toEqual(["application/pdf", "image/jpeg"]);
    expect(documents).toContain(`size_bytes between 1 and ${MAX_BYTES}`);
    for (const t of CONTENT_TYPES) expect(documents).toContain(`'${t}'`);
  });
});
