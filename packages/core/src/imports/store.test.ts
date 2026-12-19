import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { dirImportStore, memoryImportStore, s3ImportStore, type ImportStore, type S3Like } from "./store";

// The same contract for every store: what was put comes back, what was deleted is gone and does not come back, and listing
// shows exactly what is left. The memory store is the fake the tests use; the folder store runs the app in dev and in the
// end-to-end run; the S3 store is exercised here against a fake client only (no AWS account exists yet).
function contract(name: string, make: () => ImportStore & { keys?: () => string[] }): void {
  describe(`${name} import store`, () => {
    it("keeps, returns and forgets a file", async () => {
      const s = make();
      expect(await s.get("imports/a/source")).toBeNull();
      await s.put("imports/a/source", Buffer.from("hello"));
      await s.put("imports/b/kept.json", Buffer.from("{}"));
      expect(Buffer.from((await s.get("imports/a/source"))!).toString()).toBe("hello");
      expect((await s.list("imports/a/")).sort()).toEqual(["imports/a/source"]);
      await s.delete("imports/a/source");
      expect(await s.get("imports/a/source")).toBeNull();
      expect(await s.list("imports/")).toEqual(["imports/b/kept.json"]);
      await s.delete("imports/a/source");
    });

    it("refuses a key that could leave its folder", async () => {
      const s = make();
      for (const bad of ["../x", "imports/../../x", "/abs", "imports\\a", "imports/a/../b"]) await expect(s.put(bad, Buffer.from("x"))).rejects.toThrow(/key/);
    });
  });
}

contract("memory", memoryImportStore);

const made: string[] = [];
contract("folder", () => {
  const dir = mkdtempSync(join(tmpdir(), "na-imports-"));
  made.push(dir);
  return dirImportStore(dir);
});
afterAll(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

it("the folder store leaves no empty folder or file behind after a delete", async () => {
  const dir = mkdtempSync(join(tmpdir(), "na-imports-"));
  made.push(dir);
  const s = dirImportStore(dir);
  await s.put("imports/a/source", Buffer.from("x"));
  await s.delete("imports/a/source");
  expect(readdirSync(dir)).toEqual([]);
});

function fakeS3(): S3Like & { objects: Map<string, Uint8Array> } {
  const objects = new Map<string, Uint8Array>();
  return {
    objects,
    async putObject(k, body) { objects.set(k, body); },
    async getObject(k) { return objects.get(k) ?? null; },
    async deleteObject(k) { objects.delete(k); },
    async listObjects(prefix) { return [...objects.keys()].filter((k) => k.startsWith(prefix)); },
  };
}
contract("s3 (fake client)", () => s3ImportStore(fakeS3()));

it("the S3 store hands the key to its client unchanged", async () => {
  const c = fakeS3();
  await s3ImportStore(c).put("imports/a/source", Buffer.from("x"));
  expect([...c.objects.keys()]).toEqual(["imports/a/source"]);
});
