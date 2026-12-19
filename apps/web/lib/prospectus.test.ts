import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PROSPECTUS_FILE, readProspectus } from "./prospectus";

describe("readProspectus", () => {
  it("reads a file from the folder and nothing outside it", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "prospectus-"));
    await writeFile(path.join(dir, "bsc-physics.pdf"), "%PDF-1.4 test");
    await writeFile(path.join(path.dirname(dir), "outside.pdf"), "secret");
    expect((await readProspectus(dir, "bsc-physics.pdf"))?.toString()).toBe("%PDF-1.4 test");
    for (const bad of ["../outside.pdf", "..%2Foutside.pdf", "bsc-physics.PDF", "bsc physics.pdf", "a/b.pdf", "bsc-physics.pdf.exe", "", ".pdf", "-x.pdf"]) {
      expect(await readProspectus(dir, bad), bad).toBeNull();
    }
  });
  it("is null when no folder is configured or the file is not there", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "prospectus-"));
    expect(await readProspectus(undefined, "x.pdf")).toBeNull();
    expect(await readProspectus(dir, "missing.pdf")).toBeNull();
  });
  it("matches the file name rule the database uses", () => {
    expect(PROSPECTUS_FILE.test("a.pdf")).toBe(true);
    expect(PROSPECTUS_FILE.test("a".repeat(82) + ".pdf")).toBe(false);
  });
});
