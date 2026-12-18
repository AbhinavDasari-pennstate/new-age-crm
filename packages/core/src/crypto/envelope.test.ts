import { describe, expect, it } from "vitest";
import { Envelope } from "./envelope";
import { KmsKeyProvider, LocalKeyProvider, awsKmsApi, createKeyProvider, kmsAlias, type DataKey, type KeyContext, type KeyProvider, type KmsApi } from "./keys";

const root = Buffer.alloc(32, 9);
const AAD = { field: "phone", subjectId: "77777777-7777-4777-8777-000000000001" };

// A provider that counts its calls, around the local one.
const counting = (inner: KeyProvider = new LocalKeyProvider(root)) => {
  const calls = { generate: 0, decrypt: 0 };
  const p: KeyProvider = {
    generateDataKey: (c: KeyContext) => (calls.generate++, inner.generateDataKey(c)),
    decryptDataKey: (w: Buffer, c: KeyContext) => (calls.decrypt++, inner.decryptDataKey(w, c)),
  };
  return { p, calls };
};

describe("envelope encryption", () => {
  it("round trips text, including characters outside ASCII", async () => {
    const e = new Envelope(new LocalKeyProvider(root), "stjohns");
    for (const v of ["+91 98765 43210", "priya@gmail.com", "\u0930\u093e\u0939\u0941\u0932 \u00e9", ""]) {
      expect(await e.decrypt(await e.encrypt(v, AAD), AAD)).toBe(v);
    }
  });

  it("gives a different blob every time for the same value", async () => {
    const e = new Envelope(new LocalKeyProvider(root), "stjohns");
    const a = await e.encrypt("+91 98765 43210", AAD);
    const b = await e.encrypt("+91 98765 43210", AAD);
    expect(a.equals(b)).toBe(false);
    // not just the nonce: the ciphertext bodies differ too
    expect(a.subarray(-30).equals(b.subarray(-30))).toBe(false);
    const other = new Envelope(new LocalKeyProvider(root), "stjohns");
    expect((await other.encrypt("+91 98765 43210", AAD)).equals(a)).toBe(false);
  });

  it("does not contain the plaintext", async () => {
    const e = new Envelope(new LocalKeyProvider(root), "stjohns");
    const blob = await e.encrypt("9876543210", AAD);
    expect(blob.toString("latin1")).not.toContain("9876543210");
    expect(blob.toString("hex")).not.toContain(Buffer.from("9876543210").toString("hex"));
  });

  it("lays the blob out as version, wrapped key length, wrapped key, nonce, ciphertext and tag", async () => {
    const e = new Envelope(new LocalKeyProvider(root), "stjohns");
    const blob = await e.encrypt("abc", AAD);
    expect(blob[0]).toBe(1);
    const wlen = blob.readUInt16BE(1);
    expect(wlen).toBe(60); // LocalKeyProvider: nonce 12 + key 32 + tag 16
    expect(blob.length).toBe(3 + wlen + 12 + 3 + 16);
  });

  it("refuses a blob that was changed anywhere", async () => {
    const e = new Envelope(new LocalKeyProvider(root), "stjohns");
    const blob = await e.encrypt("9876543210", AAD);
    for (const at of [0, 1, 5, 3 + 60 + 2, blob.length - 20, blob.length - 1]) {
      const bad = Buffer.from(blob);
      bad[at] = (bad[at] as number) ^ 1;
      await expect(e.decrypt(bad, AAD), `byte ${at}`).rejects.toThrow();
    }
    await expect(e.decrypt(blob.subarray(0, blob.length - 1), AAD)).rejects.toThrow();
    await expect(e.decrypt(Buffer.alloc(10), AAD)).rejects.toThrow();
  });

  it("is bound to the field, the lead and the college", async () => {
    const e = new Envelope(new LocalKeyProvider(root), "stjohns");
    const blob = await e.encrypt("9876543210", AAD);
    await expect(e.decrypt(blob, { ...AAD, field: "email" })).rejects.toThrow();
    await expect(e.decrypt(blob, { ...AAD, subjectId: "77777777-7777-4777-8777-000000000002" })).rejects.toThrow();
    // another college, same root secret: the wrapped key was made for stjohns
    await expect(new Envelope(new LocalKeyProvider(root), "stmarys").decrypt(blob, AAD)).rejects.toThrow();
    // another root: cannot unwrap at all
    await expect(new Envelope(new LocalKeyProvider(Buffer.alloc(32, 1)), "stjohns").decrypt(blob, AAD)).rejects.toThrow();
  });

  it("is bound to the college even when the provider hands out the same key to every college", async () => {
    const key = Buffer.alloc(32, 5);
    const sloppy: KeyProvider = {
      generateDataKey: async () => ({ plaintext: key, wrapped: Buffer.from("w") }),
      decryptDataKey: async () => key,
    };
    const blob = await new Envelope(sloppy, "stjohns").encrypt("9876543210", AAD);
    expect(await new Envelope(sloppy, "stjohns").decrypt(blob, AAD)).toBe("9876543210");
    await expect(new Envelope(sloppy, "stmarys").decrypt(blob, AAD)).rejects.toThrow();
  });

  it("reads a blob written by another instance, through the provider", async () => {
    const writer = new Envelope(new LocalKeyProvider(root), "stjohns");
    const { p, calls } = counting();
    const reader = new Envelope(p, "stjohns");
    const blob = await writer.encrypt("9876543210", AAD);
    expect(await reader.decrypt(blob, AAD)).toBe("9876543210");
    expect(await reader.decrypt(blob, AAD)).toBe("9876543210");
    expect(calls).toEqual({ generate: 0, decrypt: 1 }); // the unwrapped key is cached
  });

  it("uses one data key for many values, then a new one", async () => {
    const { p, calls } = counting();
    const e = new Envelope(p, "stjohns", { maxUses: 3 });
    for (let i = 0; i < 7; i++) await e.encrypt("v" + i, AAD);
    expect(calls.generate).toBe(3); // uses 1-3, 4-6, 7
  });

  it("uses a new data key after the old one is too old", async () => {
    let t = 1_000;
    const { p, calls } = counting();
    const e = new Envelope(p, "stjohns", { maxAgeMs: 100, now: () => t });
    await e.encrypt("a", AAD);
    t += 99;
    await e.encrypt("b", AAD);
    expect(calls.generate).toBe(1);
    t += 2;
    await e.encrypt("c", AAD);
    expect(calls.generate).toBe(2);
  });

  it("asks the provider for the college and purpose it was made for", async () => {
    const seen: KeyContext[] = [];
    const inner = new LocalKeyProvider(root);
    const p: KeyProvider = {
      generateDataKey: (c) => (seen.push(c), inner.generateDataKey(c)),
      decryptDataKey: (w, c) => (seen.push(c), inner.decryptDataKey(w, c)),
    };
    const e = new Envelope(p, "stjohns");
    await e.decrypt(await new Envelope(p, "stjohns").encrypt("x", AAD), AAD);
    expect(seen.every((c) => c.college === "stjohns" && c.purpose === "field-encryption")).toBe(true);
  });
});

describe("key providers", () => {
  it("names a college's key like the infrastructure does", () => {
    expect(kmsAlias("stjohns", "production")).toBe("alias/newage-stjohns-production");
    expect(() => kmsAlias("St Johns", "dev")).toThrow();
  });

  // A KmsApi that behaves like KMS: it keeps the data keys it issued and checks the key id and the encryption context.
  const fakeKms = () => {
    const issued = new Map<string, { plaintext: Buffer; keyId: string; context: string }>();
    const log: string[] = [];
    let n = 0;
    const kms: KmsApi = {
      async generateDataKey({ keyId, context }) {
        const id = Buffer.from("blob" + n++);
        const plaintext = Buffer.alloc(32, n);
        issued.set(id.toString("hex"), { plaintext, keyId, context: JSON.stringify(context) });
        log.push("generate " + keyId);
        return { plaintext, ciphertext: id };
      },
      async decrypt({ keyId, ciphertext, context }) {
        const k = issued.get(Buffer.from(ciphertext).toString("hex"));
        log.push("decrypt " + keyId);
        if (!k || k.keyId !== keyId || k.context !== JSON.stringify(context)) throw new Error("AccessDenied: key or encryption context does not match");
        return k.plaintext;
      },
    };
    return { kms, log };
  };

  it("sends a data key request to the college's key with the college and the purpose as the encryption context", async () => {
    const { kms, log } = fakeKms();
    const p = new KmsKeyProvider(kms, "production");
    const e = new Envelope(p, "stjohns");
    const blob = await e.encrypt("9876543210", AAD);
    expect(await new Envelope(p, "stjohns").decrypt(blob, AAD)).toBe("9876543210");
    expect(log).toEqual(["generate alias/newage-stjohns-production", "decrypt alias/newage-stjohns-production"]);
    // the same blob for another college is refused by KMS, not only by our associated data
    await expect(new Envelope(p, "stmarys").decrypt(blob, AAD)).rejects.toThrow(/AccessDenied/);
  });

  it("wraps the AWS SDK v3 command shapes (injected, not exercised against AWS)", async () => {
    const sent: unknown[] = [];
    class GenerateDataKeyCommand { constructor(readonly input: unknown) {} }
    class DecryptCommand { constructor(readonly input: unknown) {} }
    const client = {
      async send(c: unknown) {
        sent.push(c);
        return c instanceof GenerateDataKeyCommand ? { Plaintext: new Uint8Array(32), CiphertextBlob: new Uint8Array([1, 2]) } : { Plaintext: new Uint8Array(32) };
      },
    };
    const api = awsKmsApi({ client, GenerateDataKeyCommand, DecryptCommand });
    await api.generateDataKey({ keyId: "alias/k", context: { college: "c" } });
    await api.decrypt({ keyId: "alias/k", ciphertext: new Uint8Array([1, 2]), context: { college: "c" } });
    expect((sent[0] as GenerateDataKeyCommand).input).toEqual({ KeyId: "alias/k", KeySpec: "AES_256", EncryptionContext: { college: "c" } });
    expect((sent[1] as DecryptCommand).input).toEqual({ KeyId: "alias/k", CiphertextBlob: new Uint8Array([1, 2]), EncryptionContext: { college: "c" } });
    const empty = awsKmsApi({ client: { send: async () => ({}) }, GenerateDataKeyCommand, DecryptCommand });
    await expect(empty.generateDataKey({ keyId: "k", context: {} })).rejects.toThrow();
    await expect(empty.decrypt({ keyId: "k", ciphertext: new Uint8Array(), context: {} })).rejects.toThrow();
  });

  it("allows the local provider in dev and test only", () => {
    expect(createKeyProvider({ env: "dev", localRoot: root })).toBeInstanceOf(LocalKeyProvider);
    expect(createKeyProvider({ env: "test", localRoot: root })).toBeInstanceOf(LocalKeyProvider);
    const { kms } = fakeKms();
    for (const env of ["staging", "production"] as const) {
      expect(() => createKeyProvider({ env, localRoot: root })).toThrow(/KMS/);
      expect(() => createKeyProvider({ env, kms, localRoot: root })).toThrow(/local root key/);
      expect(createKeyProvider({ env, kms })).toBeInstanceOf(KmsKeyProvider);
    }
    expect(() => createKeyProvider({ env: "dev" })).toThrow();
  });

  it("will not build a local provider from a short secret", () => {
    expect(() => new LocalKeyProvider(Buffer.alloc(16))).toThrow();
  });

  it("returns a data key whose wrapped form does not hold the key", async () => {
    const dk: DataKey = await new LocalKeyProvider(root).generateDataKey({ college: "stjohns", purpose: "field-encryption" });
    expect(dk.plaintext.length).toBe(32);
    expect(dk.wrapped.includes(dk.plaintext)).toBe(false);
  });
});
