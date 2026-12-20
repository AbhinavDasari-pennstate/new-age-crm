import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { BlindIndexer, Envelope, LocalKeyProvider, protectContact } from "../crypto";
import { checkRows, type CheckDeps } from "./check";
import { guessMapping, mappingProblem, parseMapping, type Mapping } from "./mapping";

const TODAY = new Date("2026-12-19T06:00:00Z");
const provider = new LocalKeyProvider(Buffer.alloc(32, 9));
const PHYSICS = "33333333-3333-4333-8333-000000000001";

async function deps(over: Partial<CheckDeps> = {}): Promise<CheckDeps> {
  const dk = await provider.generateDataKey({ college: "test", purpose: "blind-index" });
  const bidx = await BlindIndexer.fromWrapped(provider, "test", dk.wrapped);
  const env = new Envelope(provider, "test");
  return {
    today: TODAY,
    programmes: [{ id: PHYSICS, name: "BSc Physics" }],
    protect: (id, c) => protectContact(env, bidx, id, c),
    newId: randomUUID,
    known: async () => ({ phone: [], email: [] }),
    ...over,
  };
}

const HEAD = ["Name", "Mobile", "Email", "DOB", "City", "Course", "Consent"];
const MAP = guessMapping(HEAD);

describe("guessMapping", () => {
  it("finds the usual column names, in English and in the way a fair sheet is usually headed", () => {
    expect(guessMapping(HEAD)).toEqual({ full_name: 0, phone: 1, email: 2, dob: 3, city: 4, programme: 5, consent: 6 });
    expect(guessMapping(["First Name", "Last Name", "Phone Number", "Date of Birth", "State"])).toEqual({ first_name: 0, last_name: 1, phone: 2, dob: 3, state: 4 });
  });

  it("maps a column once", () => {
    expect(Object.values(guessMapping(["Name", "Student Name"])).length).toBe(1);
  });
});

describe("mappingProblem and parseMapping", () => {
  it("wants a date of birth column, a name and a way to reach the person", () => {
    expect(mappingProblem({ full_name: 0, phone: 1 })).toBe("dob_required");
    expect(mappingProblem({ dob: 3, phone: 1 })).toBe("name_required");
    expect(mappingProblem({ dob: 3, full_name: 0 })).toBe("contact_required");
    expect(mappingProblem({ dob: 3, full_name: 0, email: 2 })).toBeNull();
    expect(mappingProblem({ dob: 3, first_name: 0, phone: 1 })).toBeNull();
  });

  it("reads the form's choices and drops a column that does not exist or is picked twice", () => {
    const form: Record<string, string> = { col_dob: "3", col_phone: "1", col_full_name: "0", col_email: "9", col_city: "1" };
    expect(parseMapping((k) => form[k] ?? "", 4)).toEqual({ dob: 3, phone: 1, full_name: 0 });
  });
});

describe("checkRows", () => {
  const rows = (...r: string[][]): string[][] => r;

  it("keeps an adult row with its contact already encrypted, indexed and masked", async () => {
    const r = await checkRows(rows(["Asha Rao", "98765 43210", "Asha@Example.com", "15/03/2001", "Kochi", "bsc physics", "Yes"]), MAP, "Kochi fair", await deps());
    expect(r.errors).toEqual([]);
    expect(r.counts).toEqual({ rows: 1, to_create: 1, dropped_dob: 0, duplicates: 0, errors: 0, without_consent: 0 });
    const k = r.kept[0]!;
    expect(k.row).toBe(2);
    expect(k.consent).toBe(true);
    expect(k.args).toMatchObject({ p_first_name: "Asha", p_last_name: "Rao", p_dob: "2001-03-15", p_city: "Kochi", p_programme_ids: [PHYSICS], p_source: "Kochi fair", p_phone_masked: "98xxxxxx10", p_email_masked: "a***@e***.com" });
    // No plain phone or address anywhere in what the import will send.
    expect(JSON.stringify(k.args)).not.toMatch(/9876543210|asha@example\.com/i);
  });

  it("drops a minor, a blank and an unreadable date of birth as 'no adult date of birth', with the row number and nothing else", async () => {
    const r = await checkRows(rows(["A One", "9876543201", "", "05/05/2012", "", "", ""], ["B Two", "9876543202", "", "", "", "", ""], ["C Three", "9876543203", "", "soon", "", "", ""], ["D Four", "9876543204", "", "01/01/2000", "", "", ""]), MAP, "s", await deps());
    expect(r.errors).toEqual([
      { row: 2, reason: "no_adult_dob" },
      { row: 3, reason: "no_adult_dob" },
      { row: 4, reason: "no_adult_dob" },
    ]);
    expect(r.kept.map((k) => k.row)).toEqual([5]);
    expect(r.counts).toMatchObject({ rows: 4, to_create: 1, dropped_dob: 3 });
    // The report and the kept rows hold nothing of the dropped people.
    const shown = JSON.stringify([r.errors, r.kept.map((k) => [k.args.p_first_name, k.args.p_last_name, k.args.p_dob, k.args.p_phone_masked])]);
    for (const s of ["A One", "B Two", "C Three", "9876543201", "98xxxxxx01", "2012", "soon"]) expect(shown).not.toContain(s);
  });

  it("leaves out a row that has an Aadhaar number in a name or a place, whole, and never protects or keeps it (blueprint C-4)", async () => {
    const d = await deps();
    const r = await checkRows(
      rows(
        ["2345 6789 0124", "9876543201", "", "01/01/2000", "", "", ""],
        ["Good One", "9876543202", "", "01/01/2000", "Kochi 234567890124", "", ""],
        ["Good Two", "9876543203", "", "01/01/2000", "Kochi", "", ""],
      ),
      MAP, "s", d,
    );
    expect(r.errors).toEqual([{ row: 2, reason: "has_aadhaar" }, { row: 3, reason: "has_aadhaar" }]);
    expect(r.kept).toHaveLength(1);
    expect(JSON.stringify(r)).not.toMatch(/2345|6789|0124/);
    expect(r.counts).toMatchObject({ rows: 3, to_create: 1, errors: 2 });
  });

  it("reads nothing but the date of birth cell of a row it drops (not even held in memory past the gate)", async () => {
    const seen: number[] = [];
    const watched = (cells: string[]) => new Proxy(cells, { get: (t, p, rcv) => (/^\d+$/.test(String(p)) ? (seen.push(Number(p)), Reflect.get(t, p, rcv)) : Reflect.get(t, p, rcv)) });
    const d = await deps({ protect: () => { throw new Error("a dropped row must never be protected"); } });
    const r = await checkRows([watched(["Minor Kid", "9876543201", "k@x.com", "05/05/2012", "", "", ""])], MAP, "s", d);
    expect(r.counts.dropped_dob).toBe(1);
    expect(seen).toEqual([MAP.dob]);
  });

  it("names every other reason by code and keeps going", async () => {
    const r = await checkRows(
      rows(
        ["", "9876543201", "", "01/01/2000", "", "", ""],
        ["No Contact", "", "", "01/01/2000", "", "", ""],
        ["Bad Phone", "12345", "", "01/01/2000", "", "", ""],
        ["Bad Mail", "", "nope", "01/01/2000", "", "", ""],
        ["Good One", "9876543205", "", "01/01/2000", "", "", ""],
        ["Same Phone", "+91 98765 43205", "", "02/02/2000", "", "", ""],
      ),
      MAP, "s", await deps(),
    );
    expect(r.errors).toEqual([
      { row: 2, reason: "name_missing" },
      { row: 3, reason: "contact_missing" },
      { row: 4, reason: "phone_invalid" },
      { row: 5, reason: "email_invalid" },
      { row: 7, reason: "duplicate_in_file" },
    ]);
    expect(r.counts).toEqual({ rows: 6, to_create: 1, dropped_dob: 0, duplicates: 1, errors: 4, without_consent: 1 });
  });

  it("skips a person who is already a lead, found by the blind index, and counts it as a duplicate", async () => {
    const d = await deps();
    const probe = await checkRows(rows(["Old Lead", "9876543299", "", "01/01/2000", "", "", ""]), MAP, "s", d);
    const phoneIdx = probe.kept[0]!.args.p_phone_bidx as string;
    const r = await checkRows(rows(["Old Lead", "98765 43299", "", "01/01/2000", "", "", ""], ["New Lead", "9876543288", "", "01/01/2000", "", "", ""]), MAP, "s", { ...d, known: async (b) => ({ phone: b.phone.filter((x) => x === phoneIdx), email: [] }) });
    expect(r.errors).toEqual([{ row: 2, reason: "already_a_lead" }]);
    expect(r.kept.map((k) => k.row)).toEqual([3]);
    expect(r.counts.duplicates).toBe(1);
  });

  it("counts the kept rows with no consent evidence (they stay marketing blocked)", async () => {
    const r = await checkRows(rows(["A One", "9876543201", "", "01/01/2000", "", "", "yes"], ["B Two", "9876543202", "", "01/01/2000", "", "", ""], ["C Three", "9876543203", "", "01/01/2000", "", "", "no"]), MAP, "s", await deps());
    expect(r.kept.map((k) => k.consent)).toEqual([true, false, false]);
    expect(r.counts.without_consent).toBe(2);
    const noColumn = await checkRows(rows(["A One", "9876543201", "", "01/01/2000", "", "", "yes"]), { ...MAP, consent: undefined } as Mapping, "s", await deps());
    expect(noColumn.counts.without_consent).toBe(1);
    // What the person who runs the import says about consent decides: none ignores the column, signed covers every row.
    const sheet = rows(["A One", "9876543201", "", "01/01/2000", "", "", "yes"], ["B Two", "9876543202", "", "01/01/2000", "", "", "no"]);
    const none = await checkRows(sheet, MAP, "s", { ...(await deps()), basis: "none" });
    expect(none.counts.without_consent).toBe(2);
    const signed = await checkRows(sheet, MAP, "s", { ...(await deps()), basis: "signed" });
    expect(signed.counts.without_consent).toBe(0);
    expect(signed.kept.every((k) => k.consent)).toBe(true);
  });

  it("ignores wholly empty rows, and splits a full name at its last space", async () => {
    const r = await checkRows(rows([""], ["Mary Ann Jones", "9876543201", "", "01/01/2000", "", "", ""]), MAP, "s", await deps());
    expect(r.counts.rows).toBe(1);
    expect(r.kept[0]!.args).toMatchObject({ p_first_name: "Mary Ann", p_last_name: "Jones" });
    expect(r.kept[0]!.row).toBe(3);
  });

  it("keeps the counts honest: every counted row is exactly one of created, dropped, duplicate or error", async () => {
    const r = await checkRows(rows(["A", "9876543201", "", "01/01/2000", "", "", ""], ["B", "", "", "01/01/2000", "", "", ""], ["C", "9876543203", "", "", "", "", ""], ["A again", "9876543201", "", "01/01/2000", "", "", ""]), MAP, "s", await deps());
    const c = r.counts;
    expect(c.rows).toBe(c.to_create + c.dropped_dob + c.duplicates + c.errors);
    expect(r.errors.length + r.kept.length).toBe(c.rows);
  });
});
