import type { S3Like } from "../imports/store";
import { checkPart, type DocumentStore, uuidOf } from "./store";

// The document store over S3, on the one client in packages/core/src/aws. It is not in use yet, for want of two things: a signer
// for the 60 second links, and a scanner (runtime.ts). Not run against real S3.

/** What the store needs beyond the four calls the imports use. */
export interface DocumentS3 extends S3Like {
  createUpload(key: string, contentType: string): Promise<string>;
  /** Null when there is no such upload. */
  listParts(key: string, uploadId: string): Promise<{ part: number; bytes: number; etag: string }[] | null>;
  /** False when there is no such upload. */
  completeUpload(key: string, uploadId: string, parts: { part: number; etag: string }[]): Promise<boolean>;
  /** The unfinished uploads of exactly this key. */
  openUploads(key: string): Promise<string[]>;
  /** Fine when the upload is over already. */
  abortUpload(key: string, uploadId: string): Promise<void>;
}

/** Signs the links a browser uses, each good for LINK_SECONDS. */
export interface LinkSigner {
  /** An UploadPart of exactly this many bytes. */
  putPart(key: string, uploadId: string, part: number, bytes: number): Promise<string>;
  /** A GetObject that answers with this content type. */
  get(key: string, contentType: string): Promise<string>;
}

export function s3DocumentStore(s3: DocumentS3, links: LinkSigner): DocumentStore {
  return {
    async begin(key, contentType) {
      uuidOf(key, "quarantine");
      return s3.createUpload(key, contentType);
    },

    async partLink(key, uploadId, part, bytes) {
      uuidOf(key, "quarantine");
      checkPart(part, bytes);
      return links.putPart(key, uploadId, part, bytes);
    },

    async parts(key, uploadId) {
      uuidOf(key, "quarantine");
      return (await s3.listParts(key, uploadId))?.map(({ part, bytes }) => ({ part, bytes })) ?? null;
    },

    async complete(key, uploadId, bytes) {
      uuidOf(key, "quarantine");
      const arrived = await s3.listParts(key, uploadId);
      if (arrived) {
        if (arrived.length === 0 || arrived.some((p, i) => p.part !== i + 1) || arrived.reduce((n, p) => n + p.bytes, 0) !== bytes) return "incomplete";
        if (await s3.completeUpload(key, uploadId, arrived)) return "done";
      }
      // The upload is over: put together by an earlier finish, or thrown away. The list says which; the web role may not read here.
      return (await s3.listObjects(key)).includes(key) ? "done" : "gone";
    },

    async readLink(key, contentType) {
      uuidOf(key, "documents");
      return links.get(key, contentType);
    },

    // The content type is not kept: a read link names the one to answer with.
    async put(key, bytes) {
      uuidOf(key);
      await s3.putObject(key, bytes);
    },

    async get(key) {
      uuidOf(key);
      return s3.getObject(key);
    },

    async delete(key) {
      uuidOf(key);
      // Unfinished uploads go first, so a link already handed out writes nothing after this.
      if (key.startsWith("quarantine/")) for (const id of await s3.openUploads(key)) await s3.abortUpload(key, id);
      await s3.deleteObject(key);
    },
  };
}
