import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

// Per-college key management (blueprint 2.4, infra/src/storage.ts). Every college has one KMS key, alias
// newage-<college>-<env>. A data key is generated under it with an encryption context naming the college and the
// purpose, so a wrapped key taken from one college (or used for another purpose) cannot be unwrapped for another.

export type KeyContext = { college: string; purpose: "field-encryption" | "blind-index" };
export type DataKey = { plaintext: Buffer; wrapped: Buffer };

export interface KeyProvider {
  generateDataKey(ctx: KeyContext): Promise<DataKey>;
  decryptDataKey(wrapped: Buffer, ctx: KeyContext): Promise<Buffer>;
}

export type AppEnv = "dev" | "test" | "staging" | "production";

export const kmsAlias = (college: string, env: AppEnv): string => {
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(college)) throw new Error("college must be a lowercase slug");
  return `alias/newage-${college}-${env}`;
};

const ctxText = (ctx: KeyContext): string => `college=${ctx.college};purpose=${ctx.purpose}`;

// ---- local, for tests and development only ---------------------------------------------------------------------------

/**
 * Stands in for KMS where there is none: a college's wrapping key is derived from one root secret, and a data key is
 * wrapped with AES-256-GCM with the context as associated data, which is what KMS does with an encryption context.
 * It protects nothing in production (the root secret sits next to the data), so createKeyProvider refuses it there.
 */
export class LocalKeyProvider implements KeyProvider {
  readonly kind = "local";
  constructor(private readonly root: Buffer) {
    if (root.length < 32) throw new Error("the local root key must be at least 32 bytes");
  }

  private wrapKey(ctx: KeyContext): Buffer {
    return createHmac("sha256", this.root).update(`wrap|${ctx.college}`).digest();
  }

  async generateDataKey(ctx: KeyContext): Promise<DataKey> {
    const plaintext = randomBytes(32);
    const nonce = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.wrapKey(ctx), nonce);
    c.setAAD(Buffer.from(ctxText(ctx)));
    const body = Buffer.concat([c.update(plaintext), c.final()]);
    return { plaintext, wrapped: Buffer.concat([nonce, body, c.getAuthTag()]) };
  }

  async decryptDataKey(wrapped: Buffer, ctx: KeyContext): Promise<Buffer> {
    if (wrapped.length !== 12 + 32 + 16) throw new Error("not a wrapped data key");
    const d = createDecipheriv("aes-256-gcm", this.wrapKey(ctx), wrapped.subarray(0, 12));
    d.setAAD(Buffer.from(ctxText(ctx)));
    d.setAuthTag(wrapped.subarray(44));
    return Buffer.concat([d.update(wrapped.subarray(12, 44)), d.final()]);
  }
}

// ---- KMS ---------------------------------------------------------------------------------------------------------------

/** The two KMS calls the application needs. `context` is the KMS encryption context. */
export interface KmsApi {
  generateDataKey(a: { keyId: string; context: Record<string, string> }): Promise<{ plaintext: Uint8Array; ciphertext: Uint8Array }>;
  decrypt(a: { keyId: string; ciphertext: Uint8Array; context: Record<string, string> }): Promise<Uint8Array>;
}

export class KmsKeyProvider implements KeyProvider {
  readonly kind = "kms";
  constructor(private readonly kms: KmsApi, private readonly env: AppEnv) {}

  async generateDataKey(ctx: KeyContext): Promise<DataKey> {
    const r = await this.kms.generateDataKey({ keyId: kmsAlias(ctx.college, this.env), context: { ...ctx } });
    return { plaintext: Buffer.from(r.plaintext), wrapped: Buffer.from(r.ciphertext) };
  }

  async decryptDataKey(wrapped: Buffer, ctx: KeyContext): Promise<Buffer> {
    return Buffer.from(await this.kms.decrypt({ keyId: kmsAlias(ctx.college, this.env), ciphertext: wrapped, context: { ...ctx } }));
  }
}

// The AWS SDK is not a dependency yet (adding @aws-sdk/client-kms needs approval), so this adapter takes the client and the
// two command classes from the caller. Written against the SDK v3 shapes and NOT run against it: see README, "What needs live AWS".
export type AwsKmsDeps = {
  client: { send(command: unknown): Promise<unknown> };
  GenerateDataKeyCommand: new (input: { KeyId: string; KeySpec: "AES_256"; EncryptionContext: Record<string, string> }) => unknown;
  DecryptCommand: new (input: { KeyId: string; CiphertextBlob: Uint8Array; EncryptionContext: Record<string, string> }) => unknown;
};

export function awsKmsApi(d: AwsKmsDeps): KmsApi {
  return {
    async generateDataKey({ keyId, context }) {
      const r = (await d.client.send(new d.GenerateDataKeyCommand({ KeyId: keyId, KeySpec: "AES_256", EncryptionContext: context }))) as {
        Plaintext?: Uint8Array;
        CiphertextBlob?: Uint8Array;
      };
      if (!r.Plaintext || !r.CiphertextBlob) throw new Error("KMS returned no data key");
      return { plaintext: r.Plaintext, ciphertext: r.CiphertextBlob };
    },
    async decrypt({ keyId, ciphertext, context }) {
      const r = (await d.client.send(new d.DecryptCommand({ KeyId: keyId, CiphertextBlob: ciphertext, EncryptionContext: context }))) as {
        Plaintext?: Uint8Array;
      };
      if (!r.Plaintext) throw new Error("KMS returned no plaintext");
      return r.Plaintext;
    },
  };
}

/** KMS everywhere except dev and test. A local provider in staging or production would put the key next to the data. */
export function createKeyProvider(o: { env: AppEnv; kms?: KmsApi; localRoot?: Buffer }): KeyProvider {
  if (o.env === "dev" || o.env === "test") {
    if (o.kms) return new KmsKeyProvider(o.kms, o.env);
    if (!o.localRoot) throw new Error("dev and test need a local root key or a KMS client");
    return new LocalKeyProvider(o.localRoot);
  }
  if (!o.kms) throw new Error(`${o.env} needs a KMS client: a local key provider is not allowed outside dev and test`);
  if (o.localRoot) throw new Error(`${o.env} must not be given a local root key`);
  return new KmsKeyProvider(o.kms, o.env);
}
