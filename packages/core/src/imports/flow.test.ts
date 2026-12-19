import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { BlindIndexer, Envelope, LocalKeyProvider, protectContact } from "../crypto";
import { type CheckDeps } from "./check";
import { buildXlsx } from "./xlsx-fixture";
import { checkImport, errorReportCsv, finishImport, importKeys, purgeImports, uploadSource } from "./flow";
import { guessMapping } from "./mapping";
import { memoryImportStore } from "./store";

// R1-M9 acceptance, in memory: 10 adult, 5 minor and 5 blank-DOB rows write exactly 10, the source file is gone from the store,
// and the error file holds row numbers and reasons only. The same flow runs against the real create path in
// apps/worker/test/import-dob.int.test.ts.
const TODAY = new Date("2026-12-19T06:00:00Z");
const provider = new LocalKeyProvider(Buffer.alloc(32, 5));
const ID = "99999999-9999-4999-8999-000000000001";

async function deps(): Promise<CheckDeps> {
  const dk = await provider.generateDataKey({ college: "test", purpose: "blind-index" });
  const bidx = await BlindIndexer.fromWrapped(provider, "test", dk.wrapped);
  const env = new Envelope(provider, "test");
  return { today: TODAY, programmes: [], protect: (id, c) => protectContact(env, bidx, id, c), newId: randomUUID, known: async () => ({ phone: [], email: [] }) };
}

function sheet(): Uint8Array {
  const rows: (string | number)[][] = [["Name", "Mobile", "DOB"]];
  for (let i = 0; i < 10; i++) rows.push([`Adult${i} Person`, `98765432${String(10 + i)}`, "15/03/2000"]);
  for (let i = 0; i < 5; i++) rows.push([`Minor${i} Kid`, `98765433${String(10 + i)}`, "05/05/2012"]);
  for (let i = 0; i < 5; i++) rows.push([`Blank${i} Nodate`, `98765434${String(10 + i)}`, ""]);
  return buildXlsx(rows);
}

describe("an import run", () => {
  it("writes exactly the ten adults, and leaves nothing of the file behind", async () => {
    const store = memoryImportStore();
    const up = await uploadSource(store, ID, sheet());
    expect("headers" in up).toBe(true);
    expect(store.keys()).toEqual([importKeys(ID).source]);

    const mapping = guessMapping(["Name", "Mobile", "DOB"]);
    const checked = await checkImport(store, ID, mapping, "Kochi fair", await deps());
    if ("error" in checked) throw new Error(checked.error);
    expect(checked.counts).toMatchObject({ rows: 20, to_create: 10, dropped_dob: 10 });
    // After the dry run the original, with its minors, is gone; only the adult rows wait for the go.
    expect(store.keys()).toEqual([importKeys(ID).kept]);
    const heldText = Buffer.from((await store.get(importKeys(ID).kept))!).toString("utf8");
    for (let i = 0; i < 5; i++) expect(heldText).not.toContain(`Minor${i}`);
    for (let i = 0; i < 5; i++) expect(heldText).not.toContain(`Blank${i}`);

    const written: Record<string, unknown>[] = [];
    const out = await finishImport(store, ID, async (args) => {
      written.push(args);
      return { created: true, id: String(args.p_id) };
    });
    if ("error" in out) throw new Error(out.error);
    expect(written).toHaveLength(10);
    expect(written.every((a) => a.p_dob === "2000-03-15")).toBe(true);
    expect(out).toMatchObject({ created: 10, without_consent: 10 });
    expect(store.keys()).toEqual([]);

    const csv = errorReportCsv(checked.errors);
    expect(csv.split("\r\n").filter(Boolean)).toHaveLength(11);
    expect(csv).toMatch(/^Row,Reason\r\n12,No adult date of birth\r\n/);
    for (const s of ["Minor", "Blank", "Adult", "98765", "2012", "Kid"]) expect(csv).not.toContain(s);
  });

  it("deletes the file even when the import fails half way, and does not run twice", async () => {
    const store = memoryImportStore();
    await uploadSource(store, ID, sheet());
    await checkImport(store, ID, guessMapping(["Name", "Mobile", "DOB"]), "s", await deps());
    let calls = 0;
    const out = await finishImport(store, ID, async () => {
      calls++;
      if (calls === 4) throw new Error("the network dropped");
      return { created: true, id: "x" };
    }, { concurrency: 1 });
    if ("error" in out) throw new Error(out.error);
    expect(out.created).toBe(9);
    expect(out.errors).toEqual([{ row: expect.any(Number), reason: "create_failed" }]);
    expect(store.keys()).toEqual([]);
    expect(await finishImport(store, ID, async () => ({ created: true, id: "x" }))).toEqual({ error: "file_gone" });
  });

  it("counts a row the database itself calls a minor as dropped for its date of birth, not as an error", async () => {
    const store = memoryImportStore();
    await uploadSource(store, ID, buildXlsx([["Name", "Mobile", "DOB"], ["Edge Case", "9876543210", "15/03/2000"]]));
    await checkImport(store, ID, guessMapping(["Name", "Mobile", "DOB"]), "s", await deps());
    const out = await finishImport(store, ID, async () => ({ created: false, code: "minor" }));
    expect(out).toMatchObject({ created: 0, dropped_dob: 1, errors: [{ row: 2, reason: "no_adult_dob" }] });
  });

  it("refuses an unreadable upload without storing it, and a check with no file", async () => {
    const store = memoryImportStore();
    expect(await uploadSource(store, ID, new Uint8Array([1, 2, 3]))).toEqual({ error: "empty" });
    expect(store.keys()).toEqual([]);
    expect(await checkImport(store, ID, { dob: 2, full_name: 0, phone: 1 }, "s", await deps())).toEqual({ error: "file_gone" });
  });

  it("keeps the original until the check, so a wrong mapping can be corrected, and refuses a mapping with no date of birth column", async () => {
    const store = memoryImportStore();
    await uploadSource(store, ID, sheet());
    expect(await checkImport(store, ID, { full_name: 0, phone: 1 }, "s", await deps())).toEqual({ error: "dob_required" });
    expect(store.keys()).toEqual([importKeys(ID).source]);
  });

  it("purges what an abandoned run left", async () => {
    const store = memoryImportStore();
    await uploadSource(store, ID, sheet());
    await store.put(importKeys("other").kept, new Uint8Array([1]));
    await purgeImports(store, [ID, "other"]);
    expect(store.keys()).toEqual([]);
  });
});
