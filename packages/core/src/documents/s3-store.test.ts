import { AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand, DeleteObjectCommand, GetObjectCommand, ListMultipartUploadsCommand, ListObjectsV2Command, ListPartsCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { documentLinks, documentS3 } from "../aws";
import { type LinkSigner, s3DocumentStore } from "./s3-store";

// The document store over S3, against a fake `send` that is given the real SDK commands, and once over real HTTP against a
// small server of our own. Nothing here has run against AWS.
const ENV = { AWS_REGION: "ap-south-1", DOCUMENTS_BUCKET: "docs-bucket" };
const ID = "0b5b1c9e-6a1f-4c3e-9a47-3f1f6a0f9d11";
const KEY = `quarantine/${ID}`;
const DONE = `documents/${ID}`;
const at = { Bucket: "docs-bucket", Key: KEY };

const links: LinkSigner = {
  putPart: async (key, uploadId, part, bytes) => `put:${key}:${uploadId}:${part}:${bytes}`,
  get: async (key, contentType) => `get:${key}:${contentType}`,
};
const named = (name: string) => Object.assign(new Error(name), { name });

function fakeS3(answer: (command: unknown) => unknown = () => ({})) {
  const sent: { command: object; input: unknown }[] = [];
  vi.spyOn(S3Client.prototype, "send").mockImplementation(async function (command: { input: unknown }) {
    sent.push({ command: command.constructor, input: command.input });
    return answer(command) as never;
  } as never);
  return { sent, store: s3DocumentStore(documentS3(ENV), links) };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("the document store over S3", () => {
  it("begins an upload and says which parts arrived", async () => {
    const { sent, store } = fakeS3((c) =>
      c instanceof CreateMultipartUploadCommand ? { UploadId: "u1" } : { Parts: [{ PartNumber: 2, Size: 7, ETag: "b" }, { PartNumber: 1, Size: 5, ETag: "a" }] });
    expect(await store.begin(KEY, "application/pdf")).toBe("u1");
    expect(await store.parts(KEY, "u1")).toEqual([{ part: 1, bytes: 5 }, { part: 2, bytes: 7 }]);
    expect(sent).toEqual([
      { command: CreateMultipartUploadCommand, input: { ...at, ContentType: "application/pdf" } },
      { command: ListPartsCommand, input: { ...at, UploadId: "u1" } },
    ]);
  });

  it("says an upload is gone only when S3 says so", async () => {
    let failure = named("NoSuchUpload");
    const { store } = fakeS3(() => {
      throw failure;
    });
    expect(await store.parts(KEY, "u1")).toBeNull();
    failure = named("AccessDenied");
    await expect(store.parts(KEY, "u1")).rejects.toThrow("AccessDenied");
  });

  it("puts the parts together only when every one is there and they add up", async () => {
    let parts: object[] = [{ PartNumber: 1, Size: 5, ETag: "a" }];
    const { sent, store } = fakeS3((c) => (c instanceof ListPartsCommand ? { Parts: parts } : {}));
    expect(await store.complete(KEY, "u1", 12)).toBe("incomplete");
    parts = [{ PartNumber: 2, Size: 12, ETag: "b" }];
    expect(await store.complete(KEY, "u1", 12)).toBe("incomplete");
    parts = [];
    expect(await store.complete(KEY, "u1", 12)).toBe("incomplete");
    expect(sent.some((s) => s.command === CompleteMultipartUploadCommand)).toBe(false);

    parts = [{ PartNumber: 1, Size: 5, ETag: "a" }, { PartNumber: 2, Size: 7, ETag: "b" }];
    expect(await store.complete(KEY, "u1", 12)).toBe("done");
    expect(sent.at(-1)).toEqual({
      command: CompleteMultipartUploadCommand,
      input: { ...at, UploadId: "u1", MultipartUpload: { Parts: [{ PartNumber: 1, ETag: "a" }, { PartNumber: 2, ETag: "b" }] } },
    });
  });

  it("answers a repeated finish from the list, which needs no right to read the file", async () => {
    let there = true;
    const { sent, store } = fakeS3((c) => {
      if (c instanceof ListPartsCommand) throw named("NoSuchUpload");
      return { Contents: there ? [{ Key: KEY }] : [{ Key: `${KEY}x` }] };
    });
    expect(await store.complete(KEY, "u1", 12)).toBe("done");
    expect(sent.at(-1)).toEqual({ command: ListObjectsV2Command, input: { Bucket: "docs-bucket", Prefix: KEY } });
    there = false;
    expect(await store.complete(KEY, "u1", 12)).toBe("gone");
  });

  it("says done when another finish got there first", async () => {
    const { store } = fakeS3((c) => {
      if (c instanceof ListPartsCommand) return { Parts: [{ PartNumber: 1, Size: 12, ETag: "a" }] };
      if (c instanceof CompleteMultipartUploadCommand) throw named("NoSuchUpload");
      return { Contents: [{ Key: KEY }] };
    });
    expect(await store.complete(KEY, "u1", 12)).toBe("done");
  });

  it("deletes a file with every unfinished upload of it, and nothing of a neighbour", async () => {
    const { sent, store } = fakeS3((c) => (c instanceof ListMultipartUploadsCommand ? { Uploads: [{ Key: KEY, UploadId: "u1" }, { Key: `${KEY}x`, UploadId: "u2" }, { Key: KEY, UploadId: "u3" }] } : {}));
    await store.delete(KEY);
    expect(sent).toEqual([
      { command: ListMultipartUploadsCommand, input: { Bucket: "docs-bucket", Prefix: KEY } },
      { command: AbortMultipartUploadCommand, input: { ...at, UploadId: "u1" } },
      { command: AbortMultipartUploadCommand, input: { ...at, UploadId: "u3" } },
      { command: DeleteObjectCommand, input: at },
    ]);
    sent.length = 0;
    await store.delete(DONE);
    expect(sent.map((s) => s.command)).toEqual([DeleteObjectCommand]);
  });

  it("goes on when an unfinished upload ended by itself", async () => {
    const { sent, store } = fakeS3((c) => {
      if (c instanceof AbortMultipartUploadCommand) throw named("NoSuchUpload");
      return c instanceof ListMultipartUploadsCommand ? { Uploads: [{ Key: KEY, UploadId: "u1" }] } : {};
    });
    await store.delete(KEY);
    expect(sent.at(-1)?.command).toBe(DeleteObjectCommand);
  });

  it("puts and gets through the client the imports use, and hands links to the signer", async () => {
    const { sent, store } = fakeS3((c) => (c instanceof GetObjectCommand ? { Body: { transformToByteArray: async () => Uint8Array.from([1]) } } : {}));
    await store.put(DONE, Uint8Array.from([9]), "image/jpeg");
    expect(await store.get(KEY)).toEqual(Uint8Array.from([1]));
    expect(sent.map((s) => s.command)).toEqual([PutObjectCommand, GetObjectCommand]);
    expect(await store.partLink(KEY, "u1", 2, 7)).toBe(`put:${KEY}:u1:2:7`);
    expect(await store.readLink(DONE, "image/jpeg")).toBe(`get:${DONE}:image/jpeg`);
  });

  it("takes no other key, uploads only to quarantine and reads only what was released", async () => {
    const { sent, store } = fakeS3();
    for (const key of ["imports/a", `documents/../${ID}`, `quarantine/${ID}/x`, ""]) {
      await expect(store.get(key)).rejects.toThrow("invalid document key");
      await expect(store.put(key, new Uint8Array(1), "image/jpeg")).rejects.toThrow("invalid document key");
      await expect(store.delete(key)).rejects.toThrow("invalid document key");
    }
    await expect(store.begin(DONE, "image/jpeg")).rejects.toThrow("invalid document key");
    await expect(store.partLink(DONE, "u1", 1, 1)).rejects.toThrow("invalid document key");
    await expect(store.complete(DONE, "u1", 1)).rejects.toThrow("invalid document key");
    await expect(store.readLink(KEY, "image/jpeg")).rejects.toThrow("invalid document key");
    expect(sent).toEqual([]);
  });
});

describe("with the real link signer", () => {
  it("makes no link for a file with no clean scan, and a 60 second one for a released file", async () => {
    vi.stubEnv("AWS_ACCESS_KEY_ID", "made-up-id");
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", "made-up-secret");
    const signer = documentLinks(ENV);
    const get = vi.spyOn(signer, "get");
    const store = s3DocumentStore(documentS3(ENV), signer);
    await expect(store.readLink(KEY, "image/jpeg")).rejects.toThrow("invalid document key");
    expect(get).not.toHaveBeenCalled();
    const link = new URL(await store.readLink(DONE, "image/jpeg"));
    expect(link.pathname).toBe(`/${DONE}`);
    expect(link.searchParams.get("X-Amz-Expires")).toBe("60");
  });
});

describe("what goes over the wire", () => {
  let server: Server | undefined;
  afterEach(() => server?.close());

  it("starts and ends an upload without asking for part checksums, because the parts come from a browser that sends none", async () => {
    const seen: { url: string; headers: Record<string, unknown> }[] = [];
    server = createServer((req, res) => {
      seen.push({ url: req.url ?? "", headers: req.headers });
      req.resume().on("end", () => {
        res.setHeader("content-type", "application/xml");
        const xml = req.url?.includes("uploads") ? "<InitiateMultipartUploadResult><UploadId>u1</UploadId></InitiateMultipartUploadResult>"
          : req.method === "GET" ? "<ListPartsResult><Part><PartNumber>1</PartNumber><Size>5</Size><ETag>a</ETag></Part></ListPartsResult>"
          : "<CompleteMultipartUploadResult><ETag>x</ETag></CompleteMultipartUploadResult>";
        res.end(xml);
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    vi.stubEnv("AWS_ENDPOINT_URL_S3", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    vi.stubEnv("AWS_ACCESS_KEY_ID", "local");
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", "local");
    const store = s3DocumentStore(documentS3(ENV), links);
    expect(await store.begin(KEY, "application/pdf")).toBe("u1");
    expect(await store.complete(KEY, "u1", 5)).toBe("done");
    expect(seen).toHaveLength(3);
    expect(seen.flatMap((s) => Object.keys(s.headers)).filter((h) => h.includes("checksum"))).toEqual([]);
  });
});
