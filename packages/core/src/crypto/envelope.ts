import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { DataKey, KeyContext, KeyProvider } from "./keys";

// Field encryption (blueprint 2.4): AES-256-GCM under a data key that KMS wraps under the college's key. A blob is
//   [version 1][wrapped key length, 2 bytes BE][wrapped key][nonce, 12 bytes][ciphertext][tag, 16 bytes]
// The wrapped key travels with the value, so a value can be read years later without a lookup, and KMS is called once
// per cached data key, not once per field. The associated data names the college, the field and the lead, so a
// ciphertext copied to another field or another lead's row fails to decrypt instead of showing the wrong person.

const VERSION = 1;
const NONCE = 12;
const TAG = 16;

export type FieldAad = { field: string; subjectId: string };

export type EnvelopeOptions = {
  /** A data key encrypts at most this many values before a new one is generated. */
  maxUses?: number;
  /** ...or lives this long. */
  maxAgeMs?: number;
  now?: () => number;
};

export class Envelope {
  private current: { key: DataKey; uses: number; born: number } | null = null;
  private readonly unwrapped = new Map<string, { key: Buffer; born: number }>();
  private readonly maxUses: number;
  private readonly maxAgeMs: number;
  private readonly now: () => number;

  constructor(private readonly provider: KeyProvider, readonly college: string, o: EnvelopeOptions = {}) {
    this.maxUses = o.maxUses ?? 1000;
    this.maxAgeMs = o.maxAgeMs ?? 5 * 60_000;
    this.now = o.now ?? Date.now;
  }

  private ctx(): KeyContext {
    return { college: this.college, purpose: "field-encryption" };
  }

  private aad(a: FieldAad): Buffer {
    return Buffer.from(`newage/v${VERSION}|${this.college}|${a.field}|${a.subjectId}`, "utf8");
  }

  private async dataKey(): Promise<DataKey> {
    const t = this.now();
    const c = this.current;
    if (c && c.uses < this.maxUses && t - c.born < this.maxAgeMs) {
      c.uses++;
      return c.key;
    }
    const key = await this.provider.generateDataKey(this.ctx());
    this.current = { key, uses: 1, born: t };
    this.unwrapped.set(key.wrapped.toString("hex"), { key: key.plaintext, born: t });
    return key;
  }

  async encrypt(plain: string, a: FieldAad): Promise<Buffer> {
    const dk = await this.dataKey();
    const nonce = randomBytes(NONCE);
    const c = createCipheriv("aes-256-gcm", dk.plaintext, nonce);
    c.setAAD(this.aad(a));
    const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
    const head = Buffer.alloc(3);
    head[0] = VERSION;
    head.writeUInt16BE(dk.wrapped.length, 1);
    return Buffer.concat([head, dk.wrapped, nonce, body, c.getAuthTag()]);
  }

  async decrypt(blob: Buffer, a: FieldAad): Promise<string> {
    if (blob.length < 3 + NONCE + TAG || blob[0] !== VERSION) throw new Error("not an encrypted field of a known version");
    const wlen = blob.readUInt16BE(1);
    if (blob.length < 3 + wlen + NONCE + TAG) throw new Error("encrypted field is truncated");
    const wrapped = blob.subarray(3, 3 + wlen);
    const key = await this.unwrap(wrapped);
    const nonce = blob.subarray(3 + wlen, 3 + wlen + NONCE);
    const body = blob.subarray(3 + wlen + NONCE, blob.length - TAG);
    const d = createDecipheriv("aes-256-gcm", key, nonce);
    d.setAAD(this.aad(a));
    d.setAuthTag(blob.subarray(blob.length - TAG));
    return Buffer.concat([d.update(body), d.final()]).toString("utf8");
  }

  private async unwrap(wrapped: Buffer): Promise<Buffer> {
    const id = wrapped.toString("hex");
    const t = this.now();
    const hit = this.unwrapped.get(id);
    if (hit && t - hit.born < this.maxAgeMs) return hit.key;
    const key = await this.provider.decryptDataKey(Buffer.from(wrapped), this.ctx());
    if (this.unwrapped.size >= 64) this.unwrapped.delete(this.unwrapped.keys().next().value as string);
    this.unwrapped.set(id, { key, born: t });
    return key;
  }
}
