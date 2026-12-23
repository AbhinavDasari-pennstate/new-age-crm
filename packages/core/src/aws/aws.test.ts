import { DecryptCommand, GenerateDataKeyCommand, KMSClient } from "@aws-sdk/client-kms";
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, NoSuchKey, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { s3ImportStore } from "../imports/store";
import { auditStore, AwsConfigError, documentLinks, importS3, kmsApi } from "./index";

// The real SDK command classes go into a fake `send`, so a wrong field name fails here and nothing ever calls AWS.
type Sent = { command: unknown; region: string };

function fakeSend(client: typeof S3Client | typeof KMSClient, answer: (command: unknown) => unknown): Sent[] {
  const sent: Sent[] = [];
  vi.spyOn(client.prototype, "send").mockImplementation(async function (this: { config: { region(): Promise<string> } }, command: unknown) {
    sent.push({ command, region: await this.config.region() });
    return answer(command) as never;
  } as never);
  return sent;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const ENV = { AWS_REGION: "ap-south-1", DOCUMENTS_BUCKET: "docs-bucket", AUDIT_BUCKET: "audit-bucket" };

describe("region and settings", () => {
  it("refuses any region but ap-south-1, so nothing leaves India", async () => {
    for (const region of ["us-east-1", "ap-south-2"]) {
      const env = { ...ENV, AWS_REGION: region };
      await expect(kmsApi(env)).rejects.toThrow("AWS_REGION must be ap-south-1");
      await expect(auditStore(env)).rejects.toThrow("AWS_REGION must be ap-south-1");
      expect(() => importS3(env)).toThrow("AWS_REGION must be ap-south-1");
    }
  });

  it("names every missing setting, and carries the first as the code a log line keeps", async () => {
    await expect(kmsApi({})).rejects.toThrow("Missing configuration: AWS_REGION");
    expect(() => importS3({})).toThrow("Missing configuration: AWS_REGION, DOCUMENTS_BUCKET");
    const e = await auditStore({ AWS_REGION: "ap-south-1", AUDIT_BUCKET: " " }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AwsConfigError);
    expect(e).toMatchObject({ name: "AwsConfigError", code: "AUDIT_BUCKET", message: "Missing configuration: AUDIT_BUCKET" });
  });
});

describe("kmsApi", () => {
  it("asks KMS in ap-south-1 with the key, the key spec and the encryption context", async () => {
    const sent = fakeSend(KMSClient, (c) => (c instanceof GenerateDataKeyCommand ? { Plaintext: Buffer.alloc(32, 1), CiphertextBlob: Buffer.alloc(8, 2) } : { Plaintext: Buffer.alloc(32, 3) }));
    const api = await kmsApi(ENV);
    const context = { college: "stjohns", purpose: "blind-index" };
    await api.generateDataKey({ keyId: "alias/newage-stjohns-staging", context });
    expect(Buffer.from(await api.decrypt({ keyId: "alias/newage-stjohns-staging", ciphertext: Buffer.alloc(8, 2), context }))).toEqual(Buffer.alloc(32, 3));
    expect(sent.map((s) => s.region)).toEqual(["ap-south-1", "ap-south-1"]);
    expect(sent[0]?.command).toBeInstanceOf(GenerateDataKeyCommand);
    expect((sent[0]?.command as GenerateDataKeyCommand).input).toEqual({ KeyId: "alias/newage-stjohns-staging", KeySpec: "AES_256", EncryptionContext: context });
    expect(sent[1]?.command).toBeInstanceOf(DecryptCommand);
    expect((sent[1]?.command as DecryptCommand).input).toEqual({ KeyId: "alias/newage-stjohns-staging", CiphertextBlob: Buffer.alloc(8, 2), EncryptionContext: context });
  });
});

describe("importS3", () => {
  const body = (bytes: Uint8Array) => ({ transformToByteArray: async () => bytes });

  it("puts, gets and deletes a sheet in the documents bucket", async () => {
    const sent = fakeSend(S3Client, (c) => (c instanceof GetObjectCommand ? { Body: body(Uint8Array.from([1, 2])) } : {}));
    const store = s3ImportStore(importS3(ENV));
    await store.put("imports/r/source", Uint8Array.from([9]));
    expect(await store.get("imports/r/source")).toEqual(Uint8Array.from([1, 2]));
    await store.delete("imports/r/source");
    const at = { Bucket: "docs-bucket", Key: "imports/r/source" };
    expect(sent.map((s) => [(s.command as object).constructor, (s.command as { input: unknown }).input, s.region])).toEqual([
      [PutObjectCommand, { ...at, Body: Uint8Array.from([9]) }, "ap-south-1"],
      [GetObjectCommand, at, "ap-south-1"],
      [DeleteObjectCommand, at, "ap-south-1"],
    ]);
  });

  it("reads a missing sheet as null, and lets every other refusal through", async () => {
    let failure: Error = new NoSuchKey({ message: "no", $metadata: {} });
    fakeSend(S3Client, () => {
      throw failure;
    });
    const store = s3ImportStore(importS3(ENV));
    expect(await store.get("imports/r/source")).toBeNull();
    failure = Object.assign(new Error("denied"), { name: "AccessDenied" });
    await expect(store.get("imports/r/source")).rejects.toThrow("denied");
  });

  it("lists every page under a prefix", async () => {
    const sent = fakeSend(S3Client, (c) =>
      (c as ListObjectsV2Command).input.ContinuationToken === undefined
        ? { Contents: [{ Key: "imports/r/source" }], IsTruncated: true, NextContinuationToken: "n" }
        : { Contents: [{ Key: "imports/r/kept.json" }] },
    );
    expect(await s3ImportStore(importS3(ENV)).list("imports/r/")).toEqual(["imports/r/kept.json", "imports/r/source"]);
    expect(sent.map((s) => (s.command as ListObjectsV2Command).input)).toEqual([
      { Bucket: "docs-bucket", Prefix: "imports/r/" },
      { Bucket: "docs-bucket", Prefix: "imports/r/", ContinuationToken: "n" },
    ]);
  });
});

// Signing is arithmetic on the machine: with made-up credentials these links are built in full and nothing is sent.
describe("documentLinks", () => {
  const KEY = "quarantine/0b5b1c9e-6a1f-4c3e-9a47-3f1f6a0f9d11";
  const links = () => {
    vi.stubEnv("AWS_ACCESS_KEY_ID", "made-up-id");
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", "made-up-secret");
    return documentLinks(ENV);
  };
  const parsed = (link: string) => {
    const url = new URL(link);
    return { at: `${url.protocol}//${url.host}${url.pathname}`, query: Object.fromEntries(url.searchParams) };
  };

  it("signs an upload link for one part of exactly that length, good for 60 seconds, that asks the browser for no checksum", async () => {
    const { at, query } = parsed(await links().putPart(KEY, "u1", 2, 7));
    expect(at).toBe(`https://docs-bucket.s3.ap-south-1.amazonaws.com/${KEY}`);
    expect(query).toMatchObject({ "X-Amz-Expires": "60", partNumber: "2", uploadId: "u1" });
    expect(query["X-Amz-SignedHeaders"]?.split(";")).toEqual(["content-length", "host"]);
    expect(Object.keys(query).filter((name) => name.toLowerCase().includes("checksum"))).toEqual([]);
  });

  it("signs a read link, good for 60 seconds, that answers with the content type asked for", async () => {
    const { at, query } = parsed(await links().get(KEY, "image/jpeg"));
    expect(at).toBe(`https://docs-bucket.s3.ap-south-1.amazonaws.com/${KEY}`);
    expect(query).toMatchObject({ "X-Amz-Expires": "60", "response-content-type": "image/jpeg" });
  });

  it("refuses at once another region or a missing bucket", () => {
    expect(() => documentLinks({ ...ENV, AWS_REGION: "us-east-1" })).toThrow("AWS_REGION must be ap-south-1");
    expect(() => documentLinks({ AWS_REGION: "ap-south-1" })).toThrow("Missing configuration: DOCUMENTS_BUCKET");
  });
});

describe("auditStore", () => {
  it("writes without lock headers to the audit bucket and reads the object back", async () => {
    const retainUntil = new Date("2027-12-22T00:00:00Z");
    const sent = fakeSend(S3Client, (c) => (c instanceof HeadObjectCommand ? { VersionId: "v1", ObjectLockMode: "GOVERNANCE", ObjectLockRetainUntilDate: retainUntil } : { VersionId: "v1" }));
    const store = await auditStore(ENV);
    await store.put({ key: "audit/k", body: Buffer.from("x"), sha256: "ab".repeat(32), fromId: 1, toId: 1, lastHash: "cd".repeat(32), retainUntil, mode: "GOVERNANCE" });
    expect(sent.map((s) => (s.command as object).constructor)).toEqual([PutObjectCommand, HeadObjectCommand]);
    expect((sent[0]?.command as PutObjectCommand).input).toMatchObject({ Bucket: "audit-bucket", Key: "audit/k", IfNoneMatch: "*" });
    expect((sent[0]?.command as PutObjectCommand).input).not.toHaveProperty("ObjectLockMode");
    expect((sent[1]?.command as HeadObjectCommand).input).toEqual({ Bucket: "audit-bucket", Key: "audit/k" });
    expect(sent[0]?.region).toBe("ap-south-1");
  });
});
