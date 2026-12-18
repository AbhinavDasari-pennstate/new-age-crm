import { createHash } from "node:crypto";

// The audit log's hash chain (blueprint 4.5 item 10), in TypeScript. supabase/migrations/20261218200100_audit_log.sql
// builds the same text and hash in SQL (app.audit_canonical, app.audit_hash); both are pinned to one golden vector, so a
// file shipped to the Object Lock bucket can be checked later without the database.

export interface AuditRow {
  id: number | bigint;
  tenantId: string | null;
  /** Microseconds since the epoch. */
  atMicros: number | bigint;
  actorKind: string;
  actorId: string | null;
  actorLabel: string | null;
  action: string;
  tableName: string | null;
  rowId: string | null;
  fields: string[];
  reason: string | null;
  /** The text PostgreSQL gives for the jsonb column (detail::text), not a re-serialisation. */
  detailText: string;
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
}

export type ChainedRow = AuditRow & { prevHash: Buffer; hash: Buffer };

/** The hash the first row chains to: 32 zero bytes. */
export const GENESIS: Buffer = Buffer.alloc(32);

// null is '-'; anything else is its UTF-8 byte length, a colon and the text, so a value that contains the
// separator cannot be mistaken for two fields.
const field = (v: string | null): string => (v === null ? "-" : `${Buffer.byteLength(v, "utf8")}:${v}`);

export function canonical(r: AuditRow): string {
  return [
    field(String(r.id)),
    field(r.tenantId),
    field(String(r.atMicros)),
    field(r.actorKind),
    field(r.actorId),
    field(r.actorLabel),
    field(r.action),
    field(r.tableName),
    field(r.rowId),
    field(r.fields.join(",")),
    field(r.reason),
    field(r.detailText),
    field(r.ip),
    field(r.userAgent),
    field(r.requestId),
  ].join("|");
}

export function auditHash(prev: Uint8Array, r: AuditRow): Buffer {
  return createHash("sha256").update(prev).update(Buffer.from(canonical(r), "utf8")).digest();
}

export type ChainResult = { ok: boolean; checked: number; firstBadId: number | null; problem: string | null };

/**
 * Check rows in id order. `prevHash` is the hash of the row before the first one (GENESIS for a whole log, the last
 * hash of the previous file for a later file) and `prevId` its id (0 for a whole log). The messages match
 * app.verify_audit_chain().
 */
export function verifyChain(rows: ChainedRow[], prevHash: Uint8Array = GENESIS, prevId = 0): ChainResult {
  let lastId = prevId;
  let lastHash: Uint8Array = prevHash;
  for (const r of rows) {
    const id = Number(r.id);
    let problem: string | null = null;
    if (id !== lastId + 1) problem = `id is not the next id after row ${lastId}`;
    else if (!r.prevHash.equals(Buffer.from(lastHash))) problem = `prev_hash is not the hash of row ${lastId}`;
    else if (!r.hash.equals(auditHash(r.prevHash, r))) problem = "hash is not the hash of the row content";
    if (problem !== null) return { ok: false, checked: rows.length, firstBadId: id, problem };
    lastId = id;
    lastHash = r.hash;
  }
  return { ok: true, checked: rows.length, firstBadId: null, problem: null };
}
