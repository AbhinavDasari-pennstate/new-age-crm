import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GENESIS, auditHash, verifyChain, type ChainedRow } from "./hash";
import { AuditChainBroken, MemoryObjectLockStore, shipAudit, type ShipBatch, type WireRow } from "./ship";

// fixtures/sql-batch.json is a real api.audit_ship_batch() answer (made by fixtures/make-sql-batch.sql), with non-ASCII text,
// nulls, an array, a jsonb detail and rows by a user, the anonymous role and a service job. Its hashes were computed by PostgreSQL.
// That TypeScript reproduces them is the proof that a file shipped to the bucket can be verified without the database.
const batch = JSON.parse(readFileSync(new URL("./fixtures/sql-batch.json", import.meta.url), "utf8")) as Extract<ShipBatch, { ok: true }>;
const chain = (rows: WireRow[]): ChainedRow[] => rows.map((w) => ({ ...w, atMicros: BigInt(w.atMicros), prevHash: Buffer.from(w.prevHash, "hex"), hash: Buffer.from(w.hash, "hex") }));

describe("a batch made by the database", () => {
  it("is a whole chain from the genesis hash", () => {
    expect(batch.ok).toBe(true);
    expect(batch.fromId).toBe(1);
    expect(batch.prevHash).toBe(GENESIS.toString("hex"));
    expect(batch.rows.length).toBeGreaterThanOrEqual(8);
  });

  it("covers what the canonical text has to get right", () => {
    const text = JSON.stringify(batch.rows);
    expect(text).toMatch(/[^\x00-\x7f]|\\u/); // non-ASCII or escaped
    expect(batch.rows.some((r) => r.actorKind === "system")).toBe(true);
    expect(batch.rows.some((r) => r.actorLabel === "anonymous")).toBe(true);
    expect(batch.rows.some((r) => r.tenantId === null || r.rowId === null || r.reason === null)).toBe(true);
    expect(batch.rows.some((r) => r.fields.length > 1)).toBe(true);
    expect(batch.rows.some((r) => r.userAgent !== null && /[^\x00-\x7f]/.test(r.userAgent))).toBe(true);
  });

  it("verifies in TypeScript: every hash the database computed is the hash TypeScript computes", () => {
    const rows = chain(batch.rows);
    for (const r of rows) expect(auditHash(r.prevHash, r).toString("hex"), `row ${r.id}`).toBe(r.hash.toString("hex"));
    expect(verifyChain(rows, Buffer.from(batch.prevHash, "hex"), batch.prevId)).toEqual({ ok: true, checked: batch.rows.length, firstBadId: null, problem: null });
  });

  it("fails when any hashed field of any row is changed", () => {
    const edits: [string, (r: WireRow) => void][] = [
      ["tenantId", (r) => (r.tenantId = "11111111-1111-4111-8111-00000000000f")],
      ["atMicros", (r) => (r.atMicros = String(BigInt(r.atMicros) + 1n))],
      ["actorKind", (r) => (r.actorKind = r.actorKind === "user" ? "system" : "user")],
      ["actorLabel", (r) => (r.actorLabel = (r.actorLabel ?? "") + "x")],
      ["action", (r) => (r.action = "alert")],
      ["tableName", (r) => (r.tableName = (r.tableName ?? "") + "x")],
      ["rowId", (r) => (r.rowId = (r.rowId ?? "") + "x")],
      ["fields", (r) => (r.fields = [...r.fields, "x"])],
      ["reason", (r) => (r.reason = (r.reason ?? "") + "x")],
      ["detailText", (r) => (r.detailText = r.detailText + " ")],
      ["ip", (r) => (r.ip = (r.ip ?? "") + "1")],
      ["userAgent", (r) => (r.userAgent = (r.userAgent ?? "") + "x")],
      ["requestId", (r) => (r.requestId = (r.requestId ?? "") + "x")],
    ];
    for (const [name, edit] of edits) {
      const rows = batch.rows.map((r) => ({ ...r, fields: [...r.fields] }));
      edit(rows[4] as WireRow);
      const res = verifyChain(chain(rows), Buffer.from(batch.prevHash, "hex"), batch.prevId);
      expect(res.ok, name).toBe(false);
      expect(res.firstBadId, name).toBe(5);
    }
  });
});

describe("the answer a tampered chain gets from the database", () => {
  const broken = JSON.parse(readFileSync(new URL("./fixtures/sql-batch-broken.json", import.meta.url), "utf8")) as ShipBatch;

  it("is the shape shipAudit reads, and shipAudit refuses to ship on it", async () => {
    expect(broken).toMatchObject({ ok: false, firstBadId: 4 });
    const store = new MemoryObjectLockStore();
    const source = { batch: async () => broken, commit: async () => { throw new Error("must not commit"); } };
    const err = await shipAudit({ source, store, now: () => new Date("2026-12-19T01:00:00Z"), mode: "GOVERNANCE" }).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(AuditChainBroken);
    expect(err).toMatchObject({ firstBadId: 4 });
    expect(await store.latest()).toBeNull();
  });
});
