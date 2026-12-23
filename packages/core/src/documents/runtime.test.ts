import { execFile } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterAll, describe, expect, it } from "vitest";
import { documentsRuntime, folderSecret } from "./runtime";

const made: string[] = [];
const folder = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "newage-documents-test-"));
  made.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

describe("documentsRuntime", () => {
  it.each(["staging", "production", undefined, "", "Dev", "preview", "development"])("is off when APP_ENV is %s, whatever else is set", (appEnv) => {
    const dir = folder();
    expect(documentsRuntime({ APP_ENV: appEnv, DOCUMENT_STORE_DIR: dir, NEWAGE_ENV: "dev", NODE_ENV: "test", DOCUMENTS_BUCKET: "bucket" })).toBeNull();
    expect(readdirSync(dir)).toEqual([]);
  });

  it.each(["dev", "test"])("is on in %s, one per folder, with links the other process accepts", async (APP_ENV) => {
    const dir = folder();
    const a = documentsRuntime({ APP_ENV, DOCUMENT_STORE_DIR: dir })!;
    expect(documentsRuntime({ APP_ENV, DOCUMENT_STORE_DIR: dir })).toBe(a);
    expect(documentsRuntime({ APP_ENV, DOCUMENT_STORE_DIR: folder() })).not.toBe(a);
    const key = "documents/00000000-0000-4000-8000-000000000001";
    await a.store.put(key, Buffer.from("hello"), "application/pdf");
    expect(await a.scanner.verdict(key)).toBe("clean");
    // What the other process would build from the same folder: the same secret, the same files.
    const { localDocumentStore } = await import("./store");
    const { dirImportStore } = await import("../imports/store");
    const b = localDocumentStore({ files: dirImportStore(dir), secret: folderSecret(dir), now: Date.now });
    expect(await b.serve(await a.store.readLink(key, "application/pdf"))).toMatchObject({ status: 200 });
  });

  it("uses a folder in the system temp directory when none is named", () => {
    expect(documentsRuntime({ APP_ENV: "test" })).not.toBeNull();
    expect(readdirSync(join(tmpdir(), "newage-documents"))).toContain("link-secret");
  });
});

describe("folderSecret", () => {
  it("is 32 bytes made on first use and the same after that", () => {
    const dir = join(folder(), "not", "there");
    const first = folderSecret(dir);
    expect(first).toHaveLength(32);
    expect(folderSecret(dir)).toEqual(first);
    expect(readdirSync(dir)).toEqual(["link-secret"]);
  });

  it("refuses a secret file of the wrong length rather than sign with it", () => {
    const dir = folder();
    writeFileSync(join(dir, "link-secret"), "");
    expect(() => folderSecret(dir)).toThrow("32 bytes");
  });

  it("is one secret when processes start at once", async () => {
    const dir = folder();
    const module = pathToFileURL(fileURLToPath(new URL("./runtime.ts", import.meta.url))).href;
    const code = `const { folderSecret } = await import(${JSON.stringify(module)});
      while (Date.now() < Number(process.argv[2])) {}
      process.stdout.write(folderSecret(process.argv[1]).toString("hex"));`;
    const startAt = String(Date.now() + 3_000);
    const run = () => promisify(execFile)(process.execPath, ["--import", "tsx", "--input-type=module", "-e", code, dir, startAt]);
    const seen = await Promise.all(Array.from({ length: 4 }, run));
    expect(seen[0]!.stdout).toMatch(/^[0-9a-f]{64}$/);
    expect(new Set(seen.map((s) => s.stdout)).size).toBe(1);
    expect(readdirSync(dir)).toEqual(["link-secret"]);
  });
});
