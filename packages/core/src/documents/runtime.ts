import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dirImportStore } from "../imports/store";
import { type MalwareScanner, standInScanner } from "./scanner";
import { localDocumentStore, type LocalDocumentStore } from "./store";

// Which file store and scanner this process uses. There is none outside dev and test until the AWS account exists, so the
// pages say so and nothing is accepted: no variable can turn the stand-ins on anywhere else.

export type DocumentsRuntime = { store: LocalDocumentStore; scanner: MalwareScanner };

/**
 * The secret that signs the folder's links, kept in the folder so the web server and the worker agree. It is written aside and
 * then linked into place, which either happens whole or finds another process's secret already there.
 */
export function folderSecret(dir: string): Buffer {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "link-secret");
  if (!existsSync(path)) {
    const aside = `${path}.${randomUUID()}`;
    writeFileSync(aside, randomBytes(32), { mode: 0o600 });
    try {
      linkSync(aside, path);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    } finally {
      rmSync(aside, { force: true });
    }
  }
  const secret = readFileSync(path);
  if (secret.length !== 32) throw new Error("the document store's link secret is not 32 bytes");
  return secret;
}

const cache = new Map<string, DocumentsRuntime>();

export function documentsRuntime(env: Record<string, string | undefined>): DocumentsRuntime | null {
  if (env.APP_ENV !== "dev" && env.APP_ENV !== "test") return null;
  const dir = env.DOCUMENT_STORE_DIR?.trim() || join(tmpdir(), "newage-documents");
  let runtime = cache.get(dir);
  if (!runtime) {
    const store = localDocumentStore({ files: dirImportStore(dir), secret: folderSecret(dir), now: Date.now });
    runtime = { store, scanner: standInScanner(store) };
    cache.set(dir, runtime);
  }
  return runtime;
}
