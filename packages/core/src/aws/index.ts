import { s3ObjectLockStore, type ObjectLockStore } from "../audit/ship";
import { awsKmsApi, type KmsApi } from "../crypto/keys";
import type { DocumentS3, LinkSigner } from "../documents/s3-store";
import { LINK_SECONDS } from "../documents/types";
import type { S3Like } from "../imports/store";

// Server only: the one place the AWS SDK clients are built, for the web app and the worker. The SDK is loaded when a client is first
// needed, so dev and test never load it and no browser bundle gets it. Everything stays in India (blueprint 1.1).

export const AWS_REGION = "ap-south-1";

type Env = Record<string, string | undefined>;

/** `code` is the first setting at fault: a log line keeps an error's code and never its message, so this is how the log names it. */
export class AwsConfigError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = "AwsConfigError";
  }
}

/** The named settings, or an error naming every one that is missing. A region other than India's is refused. */
export function awsSettings<K extends string>(env: Env, ...names: K[]): Record<K, string> {
  const values = Object.fromEntries(names.map((n) => [n, env[n]?.trim() ?? ""])) as Record<string, string>;
  const missing = names.filter((n) => !values[n]);
  if (missing.length > 0) throw new AwsConfigError(`Missing configuration: ${missing.join(", ")}`, missing[0] as string);
  if (values.AWS_REGION !== undefined && values.AWS_REGION !== AWS_REGION) throw new AwsConfigError(`AWS_REGION must be ${AWS_REGION}`, "AWS_REGION");
  return values as Record<K, string>;
}

export async function kmsApi(env: Env): Promise<KmsApi> {
  const { AWS_REGION: region } = awsSettings(env, "AWS_REGION");
  const { KMSClient, GenerateDataKeyCommand, DecryptCommand } = await import("@aws-sdk/client-kms");
  return awsKmsApi({ client: new KMSClient({ region }), GenerateDataKeyCommand, DecryptCommand });
}

/** The documents bucket and its client. A missing setting is refused now; the SDK loads at the first call. */
function documentsBucket(env: Env, config: { requestChecksumCalculation?: "WHEN_REQUIRED" } = {}) {
  const { AWS_REGION: region, DOCUMENTS_BUCKET: Bucket } = awsSettings(env, "AWS_REGION", "DOCUMENTS_BUCKET");
  const load = () => import("@aws-sdk/client-s3").then((sdk) => ({ sdk, client: new sdk.S3Client({ region, ...config }) }));
  let loaded: ReturnType<typeof load> | undefined;
  return { Bucket, s3: () => (loaded ??= load()) };
}

/** The documents bucket as the import store sees it. */
export function importS3(env: Env): S3Like {
  return objects(documentsBucket(env));
}

/** The documents bucket as the document store sees it (documents/s3-store.ts). */
export function documentS3(env: Env): DocumentS3 {
  const bucket = documentsBucket(env);
  const { Bucket, s3 } = bucket;
  // "No such upload" only. A refusal or an outage must not read as an upload that is over.
  const over = (e: unknown): void => {
    if ((e as { name?: unknown }).name !== "NoSuchUpload") throw e;
  };
  return {
    ...objects(bucket),
    async createUpload(Key, ContentType) {
      const { sdk, client } = await s3();
      const { UploadId } = await client.send(new sdk.CreateMultipartUploadCommand({ Bucket, Key, ContentType }));
      if (!UploadId) throw new Error("S3 returned no upload id");
      return UploadId;
    },
    async listParts(Key, UploadId) {
      const { sdk, client } = await s3();
      try {
        // One page holds 1,000 parts; a document has a few.
        const { Parts } = await client.send(new sdk.ListPartsCommand({ Bucket, Key, UploadId }));
        return (Parts ?? []).map((p) => ({ part: p.PartNumber ?? 0, bytes: p.Size ?? 0, etag: p.ETag ?? "" })).sort((a, b) => a.part - b.part);
      } catch (e) {
        over(e);
        return null;
      }
    },
    async completeUpload(Key, UploadId, parts) {
      const { sdk, client } = await s3();
      try {
        await client.send(new sdk.CompleteMultipartUploadCommand({ Bucket, Key, UploadId, MultipartUpload: { Parts: parts.map((p) => ({ PartNumber: p.part, ETag: p.etag })) } }));
        return true;
      } catch (e) {
        over(e);
        return false;
      }
    },
    async openUploads(key) {
      const { sdk, client } = await s3();
      const { Uploads } = await client.send(new sdk.ListMultipartUploadsCommand({ Bucket, Prefix: key }));
      return (Uploads ?? []).flatMap((u) => (u.Key === key && u.UploadId ? [u.UploadId] : []));
    },
    async abortUpload(Key, UploadId) {
      const { sdk, client } = await s3();
      await client.send(new sdk.AbortMultipartUploadCommand({ Bucket, Key, UploadId })).catch(over);
    },
  };
}

/** The links a browser uses on the documents bucket, signed here, each good for LINK_SECONDS. */
export function documentLinks(env: Env): LinkSigner {
  // By default the SDK puts a CRC32 checksum on an UploadPart, and a signed link would hold the browser to a checksum it never sends.
  const { Bucket, s3 } = documentsBucket(env, { requestChecksumCalculation: "WHEN_REQUIRED" });
  const load = () => Promise.all([s3(), import("@aws-sdk/s3-request-presigner")]);
  return {
    async putPart(Key, UploadId, PartNumber, ContentLength) {
      const [{ sdk, client }, { getSignedUrl }] = await load();
      return getSignedUrl(client, new sdk.UploadPartCommand({ Bucket, Key, UploadId, PartNumber, ContentLength }), { expiresIn: LINK_SECONDS });
    },
    async get(Key, ResponseContentType) {
      const [{ sdk, client }, { getSignedUrl }] = await load();
      return getSignedUrl(client, new sdk.GetObjectCommand({ Bucket, Key, ResponseContentType }), { expiresIn: LINK_SECONDS });
    },
  };
}

function objects({ Bucket, s3 }: ReturnType<typeof documentsBucket>): S3Like {
  return {
    async putObject(Key, Body) {
      const { sdk, client } = await s3();
      await client.send(new sdk.PutObjectCommand({ Bucket, Key, Body }));
    },
    async getObject(Key) {
      const { sdk, client } = await s3();
      try {
        const r = await client.send(new sdk.GetObjectCommand({ Bucket, Key }));
        if (!r.Body) throw new Error("S3 returned no body");
        return await r.Body.transformToByteArray();
      } catch (e) {
        // "Missing" only. A refusal or an outage must not read as a file that is gone.
        if ((e as { name?: unknown }).name === "NoSuchKey") return null;
        throw e;
      }
    },
    async deleteObject(Key) {
      const { sdk, client } = await s3();
      await client.send(new sdk.DeleteObjectCommand({ Bucket, Key }));
    },
    async listObjects(Prefix) {
      const { sdk, client } = await s3();
      const keys: string[] = [];
      let token: string | undefined;
      do {
        const page = await client.send(new sdk.ListObjectsV2Command({ Bucket, Prefix, ...(token ? { ContinuationToken: token } : {}) }));
        for (const c of page.Contents ?? []) if (c.Key) keys.push(c.Key);
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
      return keys;
    },
  };
}

export async function auditStore(env: Env): Promise<ObjectLockStore> {
  const { AWS_REGION: region, AUDIT_BUCKET: bucket } = awsSettings(env, "AWS_REGION", "AUDIT_BUCKET");
  const { S3Client, PutObjectCommand, ListObjectsV2Command, HeadObjectCommand } = await import("@aws-sdk/client-s3");
  return s3ObjectLockStore({ client: new S3Client({ region }), bucket, PutObjectCommand, ListObjectsV2Command, HeadObjectCommand });
}
