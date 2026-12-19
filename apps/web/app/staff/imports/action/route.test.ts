import { dirImportStore, uploadSource } from "@newage/core/imports";
import { rmSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cryptoEnv, ENV, fakeFetch, staffCookie } from "../../../../lib/test-support";
import { POST } from "./route";

const RUN = "88888888-8888-4888-8888-888888888888";
const SHEET = [
  "Name,Phone,DOB",
  "Asha Rao,9876543210,1990-01-02",
  "Bina Shah,9876543211,1988-03-04",
  "Chitra Iyer,9876543212,1995-07-08",
  "Minor Mohan,9876543213,2013-05-05",
  "Minor Mira,9876543214,2012-02-02",
  "Blank Bela,9876543215,",
].join("\n");
const run = (status: string, extra: Record<string, unknown> = {}) => ({ id: RUN, source: "Fair", consent_basis: "none", status, rows: 0, to_create: 0, created: 0, dropped_dob: 0, duplicates: 0, errors: 0, without_consent: 0, created_at: "2026-12-19T05:00:00Z", finished_at: null, by: null, error_rows: [], ...extra });
const post = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return new NextRequest("https://app.test/staff/imports/action", { method: "POST", body: form, headers: { origin: "https://app.test", cookie: staffCookie() } });
};
const location = (r: Response) => r.headers.get("location") ?? "";
const names = (calls: { url: string }[]) => calls.map((c) => c.url.split("/").pop());

let dir = "";
const left = async (): Promise<string[]> => (await readdir(dir, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name).sort();

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "newage-import-action-"));
  for (const [k, v] of Object.entries({ ...ENV, ...(await cryptoEnv()) })) vi.stubEnv(k, v);
  vi.stubEnv("IMPORT_STORE_DIR", dir);
  await uploadSource(dirImportStore(dir), RUN, new TextEncoder().encode(SHEET));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await rm(dir, { recursive: true, force: true });
});

describe("POST /staff/imports/action", () => {
  it("check: the dry run counts the sheet, keeps adults only, and gives the database numbers and row numbers only", async () => {
    const f = fakeFetch({ get_import: { json: run("uploaded") }, list_programmes: { json: [] }, existing_contacts: { json: { phone: [], email: [] } }, import_checked: { json: { checked: true } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ run: RUN, intent: "check", col_full_name: "0", col_phone: "1", col_dob: "2" }));
    expect(location(res)).toBe(`https://app.test/staff/imports?run=${RUN}&done=import_checked`);
    const saved = JSON.parse(f.calls.find((c) => c.url.endsWith("import_checked"))?.body ?? "{}");
    expect(saved.p_counts).toMatchObject({ rows: 6, to_create: 3, dropped_dob: 3 });
    // Rows 5, 6 (minors) and 7 (blank) as the sheet shows them: a number and a reason, nothing else.
    expect(saved.p_errors).toEqual([{ row: 5, reason: "no_adult_dob" }, { row: 6, reason: "no_adult_dob" }, { row: 7, reason: "no_adult_dob" }]);
    // What was sent to the database anywhere in the check holds no name, phone or date of birth from the sheet.
    const sent = f.calls.map((c) => c.body).join("\n");
    for (const secret of ["Asha", "Minor", "Blank", "98765432", "1990-01-02", "2013-05-05"]) expect(sent).not.toContain(secret);
    // The kept file holds the adults, and not a minor's name or number.
    const kept = await dirImportStore(dir).get(`imports/${RUN}/kept.json`);
    const text = new TextDecoder().decode(kept ?? new Uint8Array());
    expect(text).toContain("p_first_name");
    for (const secret of ["Minor", "Blank", "9876543213", "9876543214", "2013-05-05"]) expect(text).not.toContain(secret);
  });

  it("check: a sheet with no date of birth column is refused before anything is read, and the page gets the person's column choices back", async () => {
    const f = fakeFetch({ get_import: { json: run("uploaded") } });
    vi.stubGlobal("fetch", f.fetch);
    const to = new URL(location(await POST(post({ run: RUN, intent: "check", col_full_name: "0", col_phone: "1", col_email: "" }))));
    expect(to.pathname).toBe("/staff/imports");
    expect([...to.searchParams.keys()].sort()).toEqual(["col_city", "col_consent", "col_dob", "col_email", "col_first_name", "col_full_name", "col_last_name", "col_phone", "col_programme", "col_state", "error", "run"]);
    expect(Object.fromEntries(to.searchParams)).toMatchObject({ run: RUN, error: "dob_required", col_full_name: "0", col_phone: "1", col_email: "-", col_dob: "-" });
    expect(names(f.calls)).toEqual(["get_import"]);
  });

  it("import: writes only the three adults through create_lead, then deletes every file of the run", async () => {
    const checked = fakeFetch({ get_import: { json: run("uploaded") }, list_programmes: { json: [] }, existing_contacts: { json: { phone: [], email: [] } }, import_checked: { json: { checked: true } } });
    vi.stubGlobal("fetch", checked.fetch);
    await POST(post({ run: RUN, intent: "check", col_full_name: "0", col_phone: "1", col_dob: "2" }));
    // The sheet itself is gone as soon as the adults are kept: a minor's row is not in storage past the check.
    expect(await left()).toEqual(["kept.json"]);

    let n = 0;
    const f = fakeFetch({ get_import: { json: run("checked", { to_create: 3 }) }, import_begin: { json: { begun: true } }, create_lead: () => ({ json: { created: true, id: `00000000-0000-4000-8000-00000000000${++n}` } }), import_finish: { json: { finished: true } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ run: RUN, intent: "import" }));
    expect(location(res)).toBe(`https://app.test/staff/imports?run=${RUN}&done=import_done`);
    expect(names(f.calls).filter((x) => x === "create_lead")).toHaveLength(3);
    expect(JSON.parse(f.calls.find((c) => c.url.endsWith("import_finish"))?.body ?? "{}")).toMatchObject({ p_created: 3, p_dropped: 0, p_errors: [] });
    expect(await left()).toEqual([]);
  });

  it("import: a run that was not checked is not started, and the file stays for the check", async () => {
    const f = fakeFetch({ get_import: { json: run("uploaded") }, import_begin: { json: { begun: false, code: "not_ready" } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ run: RUN, intent: "import" })))).toBe(`https://app.test/staff/imports?run=${RUN}&error=not_ready`);
    expect(names(f.calls)).not.toContain("create_lead");
    expect(await left()).toEqual(["source"]);
  });

  it("cancel: ends the run and deletes the file", async () => {
    const f = fakeFetch({ import_cancel: { json: { cancelled: true } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ run: RUN, intent: "cancel" })))).toBe("https://app.test/staff/imports?done=import_cancelled");
    expect(await left()).toEqual([]);
  });

  it("check: a second tap on Check that finds the run already checked leaves the run and its kept file alone", async () => {
    // Both posts read the run as uploaded; the first one wins, so the database answers the second with not_ready, and the run is now checked.
    let reads = 0;
    const f = fakeFetch({ get_import: () => ({ json: run(++reads === 1 ? "uploaded" : "checked") }), list_programmes: { json: [] }, existing_contacts: { json: { phone: [], email: [] } }, import_checked: { json: { checked: false, code: "not_ready" } } });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ run: RUN, intent: "check", col_full_name: "0", col_phone: "1", col_dob: "2" }));
    expect(location(res)).toBe(`https://app.test/staff/imports?run=${RUN}&error=not_ready`);
    expect(names(f.calls)).not.toContain("import_fail");
    // Nothing was purged: the kept file the first post wrote is still there for the import.
    expect(await left()).toContain("kept.json");
  });

  it("check: a cancel that lands while the check runs leaves no kept file behind, and does not fail the run", async () => {
    // The check reads the sheet, asks for the existing contacts (the cancel lands here: the run is cancelled and its files purged),
    // then writes kept.json; the database answers not_ready because the run is no longer uploaded.
    let status = "uploaded";
    const f = fakeFetch({
      get_import: () => ({ json: run(status) }),
      list_programmes: { json: [] },
      existing_contacts: () => {
        status = "cancelled";
        rmSync(join(dir, "imports", RUN), { recursive: true, force: true });
        return { json: { phone: [], email: [] } };
      },
      import_checked: { json: { checked: false, code: "not_ready" } },
    });
    vi.stubGlobal("fetch", f.fetch);
    const res = await POST(post({ run: RUN, intent: "check", col_full_name: "0", col_phone: "1", col_dob: "2" }));
    expect(location(res)).toBe(`https://app.test/staff/imports?run=${RUN}&error=not_ready`);
    expect(names(f.calls)).not.toContain("import_fail");
    expect(await left()).toEqual([]);
  });

  it("check: a run the database cannot take the counts for is failed and its files are deleted", async () => {
    const f = fakeFetch({ get_import: { json: run("uploaded") }, list_programmes: { json: [] }, existing_contacts: { json: { phone: [], email: [] } }, import_checked: { json: { checked: false, code: "invalid" } }, import_fail: { json: { failed: true } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ run: RUN, intent: "check", col_full_name: "0", col_phone: "1", col_dob: "2" })))).toBe("https://app.test/staff/imports?error=invalid");
    expect(names(f.calls)).toContain("import_fail");
    expect(await left()).toEqual([]);
  });

  it("cancel: a run that cannot be cancelled keeps its file, and the person is sent back to the run", async () => {
    const f = fakeFetch({ import_cancel: { json: { cancelled: false, code: "not_ready" } } });
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ run: RUN, intent: "cancel" })))).toBe(`https://app.test/staff/imports?run=${RUN}&error=not_ready`);
    expect(await left()).toEqual(["source"]);
  });

  it("refuses a bad run id or an intent it does not know without calling the database", async () => {
    const f = fakeFetch({});
    vi.stubGlobal("fetch", f.fetch);
    expect(location(await POST(post({ run: "x", intent: "check" })))).toBe("https://app.test/staff/imports?error=bad_input");
    expect(location(await POST(post({ run: RUN, intent: "delete" })))).toBe("https://app.test/staff/imports?error=bad_input");
    expect(f.calls).toEqual([]);
  });
});
