import type { HeadObjectCommandInput, ListObjectsV2CommandInput, PutObjectCommandInput } from "@aws-sdk/client-s3";
import { createHash, randomUUID } from "node:crypto";
import { verifyChain, type AuditRow, type ChainedRow } from "./hash";

// The daily copy of the audit log to the Object Lock bucket (blueprint 4.5 item 10, infra/src/storage.ts). Inside the
// database an attacker with enough rights can rewrite the whole chain; they cannot reach an object under retention.
// The newest object's last hash is therefore the anchor the log is verified against, and the job takes it from the
// bucket, not from the database.
//
//   1. read the bucket's newest object (its range and last hash)
//   2. record it in the log if the last run could not (api.audit_ship_commit is idempotent)
//   3. ask the database for the rows after that tip; it verifies the whole chain against the tip first
//   4. verify them again here, with the TypeScript hash, then upload one JSONL file, which the bucket locks
//   5. record the object in the log: an audit_shipped row, which goes out in the next file

export type LockMode = "GOVERNANCE" | "COMPLIANCE";
/** The minimum the log is kept: the 365 day rule of blueprint 1.1 (infra AUDIT_RETENTION_DAYS). */
export const MIN_RETENTION_DAYS = 365;

/** A row as api.audit_ship_batch returns it: JSON, with the time as microseconds in a string and the hashes in hex. */
export type WireRow = Omit<AuditRow, "id" | "atMicros"> & { id: number; atMicros: string; prevHash: string; hash: string };

export type ShipBatch =
  | { ok: true; fromId: number; prevId: number; prevHash: string; toId: number; rows: WireRow[] }
  | { ok: false; problem: string; firstBadId: number };

export type CommitArgs = { fromId: number; toId: number; lastHash: string; objectKey: string; versionId: string; sha256: string };

export interface AuditSource {
  /** api.audit_ship_batch: verifies the chain against `tip`, then returns the rows after it. */
  batch(limit: number, tip: { id: number; hash: string } | null): Promise<ShipBatch>;
  /** api.audit_ship_commit: records an object as an audit_shipped row. Repeating it writes nothing. */
  commit(c: CommitArgs): Promise<number>;
}

export type ShippedObject = {
  key: string;
  versionId: string;
  sha256: string;
  fromId: number;
  toId: number;
  lastHash: string;
  retainUntil: Date;
  mode: LockMode;
};

export interface ObjectLockStore {
  /** Writes a new object under retention. Never overwrites: a key that exists is an error. */
  put(o: { key: string; body: Buffer; sha256: string; fromId: number; toId: number; lastHash: string; retainUntil: Date; mode: LockMode }): Promise<ShippedObject>;
  /** The newest shipped object by key, or null for an empty bucket. */
  latest(): Promise<ShippedObject | null>;
}

export class AuditChainBroken extends Error {
  constructor(readonly problem: string, readonly firstBadId: number) {
    super(`audit chain broken at row ${firstBadId}: ${problem}`);
    this.name = "AuditChainBroken";
  }
}

const pad = (n: number) => String(n).padStart(12, "0");

/** audit/yyyy/mm/dd/<first id>-<last id>.jsonl, ids padded so keys sort in the order they were shipped. */
export function objectKey(at: Date, fromId: number, toId: number): string {
  const d = at.toISOString();
  return `audit/${d.slice(0, 4)}/${d.slice(5, 7)}/${d.slice(8, 10)}/${pad(fromId)}-${pad(toId)}.jsonl`;
}

/** The only keys shipAudit writes (objectKey). Anything else under audit/ (a live check, a note) is not a shipped object. */
const SHIPPED_KEY = /^audit\/\d{4}\/\d{2}\/\d{2}\/\d{12}-\d{12}\.jsonl$/;

const plain = (o: ShippedObject): ShippedObject => ({
  key: o.key, versionId: o.versionId, sha256: o.sha256, fromId: o.fromId, toId: o.toId, lastHash: o.lastHash, retainUntil: o.retainUntil, mode: o.mode,
});

const toChained = (w: WireRow): ChainedRow => ({ ...w, atMicros: BigInt(w.atMicros), prevHash: Buffer.from(w.prevHash, "hex"), hash: Buffer.from(w.hash, "hex") });

export type ShipOptions = {
  source: AuditSource;
  store: ObjectLockStore;
  now?: () => Date;
  /** COMPLIANCE in production, GOVERNANCE elsewhere (infra/src/storage.ts). */
  mode: LockMode;
  retentionDays?: number;
  limit?: number;
};
export type ShipResult = { status: "shipped"; object: ShippedObject; rows: number } | { status: "nothing" };

export async function shipAudit(o: ShipOptions): Promise<ShipResult> {
  const days = o.retentionDays ?? MIN_RETENTION_DAYS;
  if (days < MIN_RETENTION_DAYS) throw new Error(`retention must be at least ${MIN_RETENTION_DAYS} days`);
  if (o.mode !== "GOVERNANCE" && o.mode !== "COMPLIANCE") throw new Error("lock mode must be GOVERNANCE or COMPLIANCE");
  const now = o.now ?? (() => new Date());

  const tip = await o.store.latest();
  if (tip) await o.source.commit({ fromId: tip.fromId, toId: tip.toId, lastHash: tip.lastHash, objectKey: tip.key, versionId: tip.versionId, sha256: tip.sha256 });

  const batch = await o.source.batch(o.limit ?? 5000, tip ? { id: tip.toId, hash: tip.lastHash } : null);
  if (!batch.ok) throw new AuditChainBroken(batch.problem, batch.firstBadId);
  if (batch.rows.length === 0) return { status: "nothing" };

  const check = verifyChain(batch.rows.map(toChained), Buffer.from(batch.prevHash, "hex"), batch.prevId);
  if (!check.ok) throw new AuditChainBroken(check.problem ?? "unknown", check.firstBadId ?? batch.fromId);

  const first = batch.rows[0] as WireRow;
  const last = batch.rows.at(-1) as WireRow;
  const body = Buffer.from(batch.rows.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");
  const sha256 = createHash("sha256").update(body).digest("hex");
  const at = now();
  const object = await o.store.put({
    key: objectKey(at, first.id, last.id), body, sha256, fromId: first.id, toId: last.id, lastHash: last.hash,
    retainUntil: new Date(at.getTime() + days * 86_400_000), mode: o.mode,
  });
  await o.source.commit({ fromId: first.id, toId: last.id, lastHash: last.hash, objectKey: object.key, versionId: object.versionId, sha256 });
  return { status: "shipped", object, rows: batch.rows.length };
}

// ---- an in-memory bucket with Object Lock semantics, for tests ---------------------------------------------------------------

type Held = ShippedObject & { body: Buffer };

/** Behaves like a versioned bucket with Object Lock: no overwrite, no delete while retained, GOVERNANCE bypassable, COMPLIANCE not. */
export class MemoryObjectLockStore implements ObjectLockStore {
  failNextPut = false;
  private readonly held = new Map<string, Held>();
  constructor(private readonly clock: () => number = Date.now) {}

  async put(o: Parameters<ObjectLockStore["put"]>[0]): Promise<ShippedObject> {
    if (this.failNextPut) {
      this.failNextPut = false;
      throw new Error("bucket unreachable");
    }
    if (this.held.has(o.key)) throw new Error(`PreconditionFailed: ${o.key} exists`);
    if (o.retainUntil.getTime() <= this.clock()) throw new Error("retention must end in the future");
    const obj = plain({ ...o, versionId: randomUUID() });
    this.held.set(o.key, { ...obj, body: o.body });
    return obj;
  }

  async latest(): Promise<ShippedObject | null> {
    const keys = [...this.held.keys()].sort();
    const k = keys.at(-1);
    if (k === undefined) return null;
    return plain(this.held.get(k) as Held);
  }

  read(key: string): Buffer {
    const h = this.held.get(key);
    if (!h) throw new Error(`NoSuchKey: ${key}`);
    return h.body;
  }

  deleteVersion(key: string, versionId: string, o: { bypassGovernance?: boolean } = {}): void {
    const h = this.held.get(key);
    if (!h || h.versionId !== versionId) throw new Error("NoSuchVersion");
    const retained = h.retainUntil.getTime() > this.clock();
    if (retained && (h.mode === "COMPLIANCE" || !o.bypassGovernance)) throw new Error("AccessDenied: the object version is locked");
    this.held.delete(key);
  }

  shortenRetention(key: string, until: Date): void {
    const h = this.held.get(key);
    if (!h) throw new Error("NoSuchKey");
    if (until.getTime() < h.retainUntil.getTime()) throw new Error("AccessDenied: retention cannot be shortened");
    h.retainUntil = until;
  }
}

// ---- the S3 adapter -------------------------------------------------------------------------------------------------------------

// The client and commands are injected (packages/core/src/aws builds the real ones), so a fake bucket can stand in. It is NOT run
// against S3: see README, "What needs live AWS".
type Send = { send(command: unknown): Promise<unknown> };
// The real command classes and a test's fakes both fit; `satisfies` below checks the field names against the SDK's input types.
type Ctor = new (input: any) => unknown; // eslint-disable-line @typescript-eslint/no-explicit-any
export type S3Deps = { client: Send; bucket: string; PutObjectCommand: Ctor; ListObjectsV2Command: Ctor; HeadObjectCommand: Ctor };
type ListOut = { Contents?: { Key?: string }[]; IsTruncated?: boolean; NextContinuationToken?: string };
type HeadOut = { VersionId?: string; Metadata?: Record<string, string>; ObjectLockMode?: string; ObjectLockRetainUntilDate?: Date };
/** How much earlier than asked the bucket's retention may end: it counts from the bucket's clock, the request from ours. */
const CLOCK_SLACK_MS = 5 * 60_000;

export function s3ObjectLockStore(d: S3Deps): ObjectLockStore {
  return {
    async put(o) {
      // No lock headers: S3 asks for s3:PutObjectRetention to accept them, and nobody is given it (infra/src/task-roles.ts). The
      // bucket's default retention locks the object, and the read-back proves that it did.
      const r = (await d.client.send(
        new d.PutObjectCommand({
          Bucket: d.bucket, Key: o.key, Body: o.body, ContentType: "application/x-ndjson", IfNoneMatch: "*",
          ChecksumSHA256: Buffer.from(o.sha256, "hex").toString("base64"),
          Metadata: { "from-id": String(o.fromId), "to-id": String(o.toId), "last-hash": o.lastHash, sha256: o.sha256 },
        } satisfies PutObjectCommandInput),
      )) as { VersionId?: string };
      if (!r.VersionId) throw new Error("the bucket is not versioned: Object Lock needs versioning");
      const h = (await d.client.send(new d.HeadObjectCommand({ Bucket: d.bucket, Key: o.key } satisfies HeadObjectCommandInput))) as HeadOut;
      const until = h.ObjectLockRetainUntilDate ? new Date(h.ObjectLockRetainUntilDate) : null;
      if (h.VersionId !== r.VersionId || h.ObjectLockMode !== o.mode || !until || until.getTime() < o.retainUntil.getTime() - CLOCK_SLACK_MS) {
        throw new Error(`object ${o.key} is not locked in ${o.mode} mode until ${o.retainUntil.toISOString()}`);
      }
      return plain({ ...o, versionId: r.VersionId, retainUntil: until });
    },
    async latest() {
      let newest: string | undefined;
      let token: string | undefined;
      do {
        const page = (await d.client.send(new d.ListObjectsV2Command({ Bucket: d.bucket, Prefix: "audit/", ContinuationToken: token } satisfies ListObjectsV2CommandInput))) as ListOut;
        for (const c of page.Contents ?? []) if (c.Key && SHIPPED_KEY.test(c.Key) && (newest === undefined || c.Key > newest)) newest = c.Key;
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
      if (newest === undefined) return null;
      const h = (await d.client.send(new d.HeadObjectCommand({ Bucket: d.bucket, Key: newest }))) as HeadOut;
      const m = h.Metadata ?? {};
      if (!h.VersionId || !m["from-id"] || !m["to-id"] || !m["last-hash"] || !m.sha256 || !h.ObjectLockRetainUntilDate) throw new Error(`object ${newest} is missing its audit metadata or retention`);
      return {
        key: newest, versionId: h.VersionId, sha256: m.sha256, fromId: Number(m["from-id"]), toId: Number(m["to-id"]), lastHash: m["last-hash"],
        retainUntil: new Date(h.ObjectLockRetainUntilDate), mode: h.ObjectLockMode === "COMPLIANCE" ? "COMPLIANCE" : "GOVERNANCE",
      };
    },
  };
}
