import { mkdir, readdir, readFile, rm, rmdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

// Where an uploaded file waits between the upload and the end of the import. The app talks to this small interface only: a
// folder on disk in development and in the end-to-end run, memory in unit tests, and S3 in staging and production
// (the S3 client is wired when the AWS account exists; until then the app refuses to start an import there).

export interface ImportStore {
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  delete(key: string): Promise<void>;
  list(prefix: string): Promise<string[]>;
}

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** A key is plain segments joined by "/": no leading slash, no dots at the start of a segment (so no "..") and no backslash. */
function checked(key: string): string {
  if (key === "" || !key.split("/").every((s) => SEGMENT.test(s))) throw new Error("invalid import key");
  return key;
}

export function memoryImportStore(): ImportStore & { keys(): string[] } {
  const files = new Map<string, Uint8Array>();
  return {
    async put(key, bytes) {
      files.set(checked(key), Uint8Array.from(bytes));
    },
    async get(key) {
      const b = files.get(checked(key));
      return b ? Uint8Array.from(b) : null;
    },
    async delete(key) {
      files.delete(checked(key));
    },
    async list(prefix) {
      return [...files.keys()].filter((k) => k.startsWith(prefix)).sort();
    },
    keys: () => [...files.keys()].sort(),
  };
}

export function dirImportStore(root: string): ImportStore {
  const path = (key: string): string => join(root, ...checked(key).split("/"));
  async function walk(dir: string, rel: string): Promise<string[]> {
    const out: string[] = [];
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const next = rel === "" ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) out.push(...(await walk(join(dir, e.name), next)));
      else out.push(next);
    }
    return out;
  }
  return {
    async put(key, bytes) {
      const p = path(key);
      await mkdir(dirname(p), { recursive: true });
      await writeFile(p, bytes);
    },
    async get(key) {
      try {
        return new Uint8Array(await readFile(path(key)));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw e;
      }
    },
    async delete(key) {
      const p = path(key);
      await rm(p, { force: true });
      // Leave no empty run folder behind.
      const base = join(root);
      for (let d = dirname(p); d !== base && d.startsWith(base); d = dirname(d)) {
        try {
          await rmdir(d);
        } catch {
          break;
        }
      }
    },
    async list(prefix) {
      return (await walk(root, "")).filter((k) => k.startsWith(prefix)).sort();
    },
  };
}

/** The four calls the S3 store needs from a client; the AWS SDK client is adapted to this where it is wired. Not run against real S3 yet. */
export interface S3Like {
  putObject(key: string, body: Uint8Array): Promise<void>;
  getObject(key: string): Promise<Uint8Array | null>;
  deleteObject(key: string): Promise<void>;
  listObjects(prefix: string): Promise<string[]>;
}

export function s3ImportStore(client: S3Like): ImportStore {
  return {
    put: async (key, bytes) => client.putObject(checked(key), bytes),
    get: async (key) => client.getObject(checked(key)),
    delete: async (key) => client.deleteObject(checked(key)),
    list: async (prefix) => (await client.listObjects(prefix)).sort(),
  };
}
