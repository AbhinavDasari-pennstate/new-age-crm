import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { ImportStore } from "../imports/store";
import { LINK_SECONDS, MAX_BYTES } from "./types";

// Where an uploaded document lives. In staging and production this will be S3 (s3-store.ts), so each method names the S3 calls it
// stands for. In dev and test it is a folder, or memory in tests, behind signed links of our own.

export interface DocumentStore {
  /** S3 CreateMultipartUpload. */
  begin(key: string, contentType: string): Promise<string>;
  /** A presigned S3 UploadPart with the length signed. */
  partLink(key: string, uploadId: string, part: number, bytes: number): Promise<string>;
  /** S3 ListParts: what really arrived, or null when the upload is gone. */
  parts(key: string, uploadId: string): Promise<{ part: number; bytes: number }[] | null>;
  /** S3 ListParts then CompleteMultipartUpload; ListObjectsV2 when the upload is gone, to answer a repeat. */
  complete(key: string, uploadId: string, bytes: number): Promise<"done" | "incomplete" | "gone">;
  /** A presigned S3 GetObject with ResponseContentType. */
  readLink(key: string, contentType: string): Promise<string>;
  /** S3 PutObject. */
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  /** S3 GetObject; null when there is no such key. */
  get(key: string): Promise<Uint8Array | null>;
  /** S3 DeleteObject, and ListMultipartUploads with AbortMultipartUpload for the key. */
  delete(key: string): Promise<void>;
}

/** The folder version also answers its own links: the web route hands the request to these two. */
export interface LocalDocumentStore extends DocumentStore {
  /** `read` gets the signed length and reads no more; it answers null when the body is longer. */
  receive(url: string, read: (max: number) => Promise<Uint8Array | null>): Promise<{ status: 200 | 400 | 403 | 409 }>;
  serve(url: string): Promise<{ status: 200; bytes: Uint8Array; contentType: string } | { status: 403 | 404 }>;
}

const PATH = "/api/v1/files";
const UUID = "[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}";
const KEY = new RegExp(`^(quarantine|documents)/(${UUID})$`);
const UPLOAD = new RegExp(`^${UUID}$`);

/** The uuid of a key. Nothing but the two folders and a uuid is a key, so no key can point anywhere else. */
export function uuidOf(key: string, folder?: "quarantine" | "documents"): string {
  const m = KEY.exec(key);
  if (!m || (folder && m[1] !== folder)) throw new Error("invalid document key");
  return m[2]!;
}

export function checkPart(part: number, bytes: number): void {
  if (!Number.isInteger(part) || part < 1 || part > 10_000 || !Number.isInteger(bytes) || bytes < 1 || bytes > MAX_BYTES) throw new Error("invalid upload part");
}

export function localDocumentStore({ files, secret, now }: { files: ImportStore; secret: Uint8Array; now: () => number }): LocalDocumentStore {
  // An unfinished upload is uploads/<uuid>/<upload id>/: an "open" marker and one file for each part.
  const uploadDir = (key: string, uploadId: string): string => `uploads/${uuidOf(key, "quarantine")}/${uploadId}/`;

  const sign = (s: string): Buffer => createHmac("sha256", secret).update(s).digest();
  function link(query: Record<string, string>): string {
    const url = `${PATH}?${new URLSearchParams({ ...query, expires: String(now() + LINK_SECONDS * 1000) })}`;
    return `${url}&sig=${sign(url).toString("hex")}`;
  }
  // The whole address is signed, so any change to it at all is refused.
  function open(url: string, op: "put" | "get"): URLSearchParams | null {
    let u: URL;
    try {
      u = new URL(url, "http://local");
    } catch {
      return null;
    }
    const m = /^(.*)&sig=([0-9a-f]{64})$/.exec(u.pathname + u.search);
    if (!m || !timingSafeEqual(sign(m[1]!), Buffer.from(m[2]!, "hex"))) return null;
    const q = new URLSearchParams(m[1]!.slice(PATH.length + 1));
    return q.get("op") === op && now() < Number(q.get("expires")) ? q : null;
  }

  async function drop(prefix: string): Promise<void> {
    for (const k of await files.list(prefix)) await files.delete(k);
  }

  async function parts(key: string, uploadId: string): Promise<{ part: number; bytes: number }[] | null> {
    const dir = uploadDir(key, uploadId);
    if (!UPLOAD.test(uploadId) || !(await files.get(`${dir}open`))) return null;
    const out: { part: number; bytes: number }[] = [];
    for (const k of await files.list(dir)) {
      const part = Number(k.slice(dir.length));
      const b = Number.isInteger(part) ? await files.get(k) : null;
      if (b) out.push({ part, bytes: b.length });
    }
    return out.sort((a, b) => a.part - b.part);
  }

  return {
    async begin(key) {
      const id = randomUUID();
      await files.put(`${uploadDir(key, id)}open`, new Uint8Array());
      return id;
    },

    async partLink(key, uploadId, part, bytes) {
      uuidOf(key, "quarantine");
      checkPart(part, bytes);
      if (!UPLOAD.test(uploadId)) throw new Error("invalid upload part");
      return link({ op: "put", key, upload: uploadId, part: String(part), bytes: String(bytes) });
    },

    parts,

    async complete(key, uploadId, bytes) {
      uuidOf(key, "quarantine");
      if ((await files.get(key))?.length === bytes) return "done";
      const arrived = await parts(key, uploadId);
      if (!arrived) return "gone";
      if (arrived.length === 0 || arrived.some((p, i) => p.part !== i + 1) || arrived.reduce((n, p) => n + p.bytes, 0) !== bytes) return "incomplete";
      const dir = uploadDir(key, uploadId);
      const read: Uint8Array[] = [];
      for (const p of arrived) {
        const b = await files.get(`${dir}${p.part}`);
        if (!b) return "incomplete";
        read.push(b);
      }
      await files.put(key, Buffer.concat(read));
      await drop(dir);
      return "done";
    },

    async readLink(key, contentType) {
      uuidOf(key, "documents");
      return link({ op: "get", key, type: contentType });
    },

    async put(key, bytes) {
      uuidOf(key);
      await files.put(key, bytes);
    },

    async get(key) {
      uuidOf(key);
      return files.get(key);
    },

    async delete(key) {
      const id = uuidOf(key);
      // The upload's marker goes first, so a link already handed out writes nothing after this.
      if (key.startsWith("quarantine/")) await drop(`uploads/${id}/`);
      await files.delete(key);
    },

    async receive(url, read) {
      // Checked before a byte is read, as S3 does: an unsigned request is never read, and a slow part that began in time is accepted.
      const q = open(url, "put");
      if (!q) return { status: 403 };
      const want = Number(q.get("bytes"));
      const bytes = await read(want);
      if (bytes?.length !== want) return { status: 400 };
      const key = q.get("key")!;
      const dir = uploadDir(key, q.get("upload")!);
      // A file that has been put together is fixed.
      if (!(await files.get(`${dir}open`)) || (await files.get(key))) return { status: 409 };
      await files.put(`${dir}${q.get("part")}`, bytes);
      return { status: 200 };
    },

    async serve(url) {
      const q = open(url, "get");
      if (!q) return { status: 403 };
      const bytes = await files.get(q.get("key")!);
      return bytes ? { status: 200, bytes, contentType: q.get("type")! } : { status: 404 };
    },
  };
}
